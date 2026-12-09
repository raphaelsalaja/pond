import type Database from "better-sqlite3";
import { z } from "zod";
import { spiralCell } from "../../../shared/explore-layout";
import {
  applySimilarity,
  fitSimilarity,
  mulberry32,
  nearest,
  normalize,
  Occupancy,
  pca,
  projectOne,
  umap,
} from "./layout-math";
import { readVector, readVectors } from "./vectors";
import type { VectorSet } from "./vectors";

/** Bump when the projection changes, so every scope lays out again (aligned to its old map) rather than mixing methods. */
const METHOD = "explore-1";
/** Fewer Saves with a vector than this make no map worth remembering: they wait in the ring until there are more. */
export const MIN_LAYOUT = 24;
/** UMAP runs on at most this many Saves; the rest land at the k-NN barycentre of their nearest ones, as #1062 placed arrivals. */
const MAX_LANDMARKS = 3000;
/** An arrival looks for neighbours among at most this many placed Saves, evenly sampled. */
const MAX_ARRIVAL_BASE = 8000;
const NEIGHBOURS = 8;
const DIMS = 32;
/** Share of the map's core box that cards cover; the rest is the whitespace between neighbourhoods. */
const FILL = 0.35;
/** Empty rings between the map and the ring of Saves still waiting for a vector. */
const PENDING_GAP = 2;
const SEED = 1;
/** UMAP's starting step when it starts from an older map: enough to regroup by the new model, not to rearrange islands. */
const REFINE_RATE = 0.25;

export interface ExploreModels {
  text: string;
  clip: string;
}

/** A layout is keyed by its method and both embedding models: a change to any of them lays the scope out again. */
export function exploreLayoutVersion(models: ExploreModels): string {
  return `${METHOD}|${models.text}|${models.clip}`;
}

/**
 * Explore positions are derived index data: they never touch a Save's folder on disk. There is no foreign key to
 * `saves`, so a Library rebuild keeps every map, and a Save that returns from the Trash keeps its cell. A position with
 * no `reduced` vector belongs to a Save still waiting for one, in the ring around the map.
 */
export function ensureExploreTables(sqlite: Database.Database): void {
  sqlite.exec(`
    DROP TABLE IF EXISTS explore_cells;
    CREATE TABLE IF NOT EXISTS explore_layouts (
      scope TEXT NOT NULL,
      version TEXT NOT NULL,
      text_mean BLOB NOT NULL,
      clip_mean BLOB NOT NULL,
      fused_mean BLOB NOT NULL,
      basis BLOB NOT NULL,
      dims INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (scope, version)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS explore_positions (
      scope TEXT NOT NULL,
      version TEXT NOT NULL,
      save_id TEXT NOT NULL,
      col INTEGER NOT NULL,
      row INTEGER NOT NULL,
      reduced BLOB,
      PRIMARY KEY (scope, version, save_id)
    ) WITHOUT ROWID;
    CREATE UNIQUE INDEX IF NOT EXISTS explore_positions_cell_idx
      ON explore_positions(scope, version, col, row);
  `);
}

export interface PlaceRequest {
  scope: string;
  models: ExploreModels;
  /** The Saves in the scope, oldest first. */
  ids: ReadonlyArray<string>;
}

export interface PlaceResult {
  /** True when the scope was laid out from scratch: its first map, or a new model or method. */
  full: boolean;
  /** Saves given a place by meaning in this run, and Saves put in the waiting ring. */
  placed: number;
  pending: number;
  /** Saves whose old place on a previous model's map anchored this one. */
  aligned: number;
  readMs: number;
  computeMs: number;
  writeMs: number;
}

const PositionRowSchema = z.object({
  id: z.string(),
  col: z.number().int(),
  row: z.number().int(),
  reduced: z.instanceof(Uint8Array).nullable(),
});
type PositionRow = z.infer<typeof PositionRowSchema>;

const LayoutRowSchema = z.object({
  textMean: z.instanceof(Uint8Array),
  clipMean: z.instanceof(Uint8Array),
  fusedMean: z.instanceof(Uint8Array),
  basis: z.instanceof(Uint8Array),
  dims: z.number().int().positive(),
});
const VersionRowSchema = z.object({ version: z.string() });

const floats = (blob: Uint8Array) =>
  new Float32Array(
    blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength),
  );
const bytes = (values: Float32Array) =>
  Buffer.from(values.buffer, values.byteOffset, values.byteLength);

function readPositions(
  sqlite: Database.Database,
  scope: string,
  version: string,
): Array<PositionRow> {
  return z
    .array(PositionRowSchema)
    .parse(
      sqlite
        .prepare(
          "SELECT save_id AS id, col, row, reduced FROM explore_positions WHERE scope = ? AND version = ?",
        )
        .all(scope, version),
    );
}

/** The fused, modality-centred vector #1062 recommends: each kind minus its mean, summed, normalized. */
function fuse(
  i: number,
  text: VectorSet,
  clip: VectorSet,
  textMean: Float32Array,
  clipMean: Float32Array,
  scratch: Float32Array,
  out: Float32Array,
): boolean {
  out.fill(0);
  let any = false;
  if (text.dims === out.length && readVector(text, i, scratch)) {
    for (let j = 0; j < out.length; j++) {
      out[j] = (out[j] ?? 0) + (scratch[j] ?? 0) - (textMean[j] ?? 0);
    }
    any = true;
  }
  if (clip.dims === out.length && readVector(clip, i, scratch)) {
    for (let j = 0; j < out.length; j++) {
      out[j] = (out[j] ?? 0) + (scratch[j] ?? 0) - (clipMean[j] ?? 0);
    }
    any = true;
  }
  return any && normalize(out);
}

/** Puts `count` Saves in the ring around the map, filling gaps in it before going further out. */
function placePending(
  occupancy: Occupancy,
  radius: number,
  count: number,
): Array<[number, number]> {
  const start = radius < 0 ? 0 : radius + 1 + PENDING_GAP;
  let index = start === 0 ? 0 : (2 * start - 1) ** 2;
  const cells: Array<[number, number]> = [];
  for (let k = 0; k < count; k++) {
    let cell = spiralCell(index);
    while (occupancy.has(cell.col, cell.row)) cell = spiralCell(++index);
    occupancy.take(cell.col, cell.row);
    cells.push([cell.col, cell.row]);
    index++;
  }
  return cells;
}

function ringRadius(cells: Iterable<{ col: number; row: number }>): number {
  let radius = -1;
  for (const { col, row } of cells) {
    radius = Math.max(radius, Math.abs(col), Math.abs(row));
  }
  return radius;
}

/** Evenly spaced picks from `items`, at most `limit`, so the same input always gives the same sample. */
function stride<T>(items: ReadonlyArray<T>, limit: number): Array<T> {
  if (items.length <= limit) return [...items];
  return items.filter(
    (_, index) =>
      Math.floor((index * limit) / items.length) !==
      Math.floor(((index - 1) * limit) / items.length),
  );
}

/** The value at quantile `q` of an ascending array. */
function quantile(sorted: Float64Array, q: number): number {
  return (
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
  );
}

/**
 * Gives every Save in the scope a cell, and stores them. Cells that exist never move, with two exceptions: a Save in the
 * waiting ring moves once, into the map, when its vector arrives; and a full layout (the scope's first map, or a new
 * model or method) places everything again, aligned to the old map so neighbourhoods stay where they were.
 */
export function placeExploreLayout(
  sqlite: Database.Database,
  { scope, models, ids }: PlaceRequest,
): PlaceResult {
  const version = exploreLayoutVersion(models);
  const began = performance.now();
  const layout = LayoutRowSchema.safeParse(
    sqlite
      .prepare(
        "SELECT text_mean AS textMean, clip_mean AS clipMean, fused_mean AS fusedMean, basis, dims FROM explore_layouts WHERE scope = ? AND version = ?",
      )
      .get(scope, version),
  );
  const known = new Map(
    readPositions(sqlite, scope, version).map((row) => [row.id, row]),
  );
  /** A full layout reads every Save's vectors; otherwise only those of Saves not yet placed by meaning. */
  const wanted = layout.success
    ? ids.filter((id) => !known.get(id)?.reduced)
    : [...ids];
  const index = new Map(wanted.map((id, i) => [id, i]));
  const text = readVectors(sqlite, "text", models.text, index, wanted.length);
  const clip = readVectors(sqlite, "clip", models.clip, index, wanted.length);
  const readMs = performance.now() - began;
  const withVector = wanted.filter(
    (_, i) => text.has[i] === 1 || clip.has[i] === 1,
  ).length;
  if (!layout.success && withVector >= MIN_LAYOUT) {
    return fullLayout(sqlite, scope, version, wanted, text, clip, readMs);
  }

  const computeBegan = performance.now();
  const occupancy = new Occupancy();
  for (const row of known.values()) occupancy.take(row.col, row.row);
  const writes: Array<{
    id: string;
    col: number;
    row: number;
    reduced: Float32Array | null;
  }> = [];
  let placed = 0;
  if (layout.success) {
    const textMean = floats(layout.data.textMean);
    const clipMean = floats(layout.data.clipMean);
    const fusedMean = floats(layout.data.fusedMean);
    const basis = floats(layout.data.basis);
    const k = layout.data.dims;
    const d = fusedMean.length;
    const base = stride(
      [...known.values()].filter((row) => row.reduced),
      MAX_ARRIVAL_BASE,
    );
    const baseVectors = new Float32Array(base.length * k);
    for (const [b, row] of base.entries()) {
      if (row.reduced)
        baseVectors.set(floats(row.reduced).subarray(0, k), b * k);
    }
    const scratch = new Float32Array(d);
    const vector = new Float32Array(d);
    const reduced = new Float32Array(k);
    const neighbourIndex = new Int32Array(NEIGHBOURS);
    const neighbourDistance = new Float32Array(NEIGHBOURS);
    for (const [i, id] of wanted.entries()) {
      if (!fuse(i, text, clip, textMean, clipMean, scratch, vector)) continue;
      projectOne(vector, fusedMean, basis, k, reduced);
      const found = nearest(
        reduced,
        0,
        baseVectors,
        base.length,
        k,
        NEIGHBOURS,
        neighbourIndex,
        neighbourDistance,
      );
      let x = 0;
      let y = 0;
      let total = 0;
      for (let c = 0; c < found; c++) {
        const neighbour = base[neighbourIndex[c] ?? 0];
        if (!neighbour) continue;
        const weight = 1 / ((neighbourDistance[c] ?? 0) + 1e-3);
        x += neighbour.col * weight;
        y += neighbour.row * weight;
        total += weight;
      }
      /** A Save leaving the ring frees its old cell before it looks for a new one. */
      const before = known.get(id);
      if (before) occupancy.release(before.col, before.row);
      const [col, row] =
        total > 0
          ? occupancy.takeNearest(x / total, y / total)
          : occupancy.takeNearest(0, 0);
      writes.push({ id, col, row, reduced: Float32Array.from(reduced) });
      placed++;
    }
  }
  /** Saves seen for the first time with no vector yet wait in the ring; ones already there stay where they are. */
  const placedIds = new Set(writes.map((write) => write.id));
  const newcomers = wanted.filter((id) => !known.has(id) && !placedIds.has(id));
  const radius = ringRadius([
    ...[...known.values()].filter(
      (row) => row.reduced && !placedIds.has(row.id),
    ),
    ...writes,
  ]);
  const ring = placePending(occupancy, radius, newcomers.length);
  for (const [k, id] of newcomers.entries()) {
    const [col, row] = ring[k] ?? [0, 0];
    writes.push({ id, col, row, reduced: null });
  }
  const computeMs = performance.now() - computeBegan;

  const writeBegan = performance.now();
  if (writes.length > 0) {
    const remove = sqlite.prepare(
      "DELETE FROM explore_positions WHERE scope = ? AND version = ? AND save_id = ?",
    );
    const insert = sqlite.prepare(
      "INSERT INTO explore_positions (scope, version, save_id, col, row, reduced) VALUES (?, ?, ?, ?, ?, ?)",
    );
    sqlite.transaction(() => {
      /** Moving Saves leave first, so one moving into another's old cell never trips the unique index. */
      for (const write of writes) remove.run(scope, version, write.id);
      for (const write of writes) {
        insert.run(
          scope,
          version,
          write.id,
          write.col,
          write.row,
          write.reduced ? bytes(write.reduced) : null,
        );
      }
    })();
  }
  return {
    full: false,
    placed,
    pending: newcomers.length,
    aligned: 0,
    readMs,
    computeMs,
    writeMs: performance.now() - writeBegan,
  };
}

/**
 * A UMAP start from an older map: each landmark at its old cell, or, when it has none, at the old cell of its nearest
 * landmark that does, nudged a little so the two don't start on one point. Undefined when too few landmarks have one.
 */
function seedFromOld(
  landmarks: ReadonlyArray<number>,
  ids: ReadonlyArray<string>,
  old: ReadonlyMap<string, PositionRow>,
  reduced: Float32Array,
  k: number,
  rng: () => number,
): Float64Array | undefined {
  const known = landmarks.flatMap((i, l) => (old.has(ids[i] ?? "") ? [l] : []));
  if (known.length < Math.max(3, landmarks.length / 2)) return undefined;
  const knownReduced = new Float32Array(known.length * k);
  for (const [p, l] of known.entries()) {
    knownReduced.set(reduced.subarray(l * k, l * k + k), p * k);
  }
  const init = new Float64Array(landmarks.length * 2);
  const index = new Int32Array(1);
  const dist = new Float32Array(1);
  for (const [l, i] of landmarks.entries()) {
    let cell = old.get(ids[i] ?? "");
    let jitter = 0;
    if (!cell) {
      nearest(reduced, l * k, knownReduced, known.length, k, 1, index, dist);
      cell = old.get(ids[landmarks[known[index[0] ?? 0] ?? 0] ?? 0] ?? "");
      jitter = 0.5;
    }
    init[l * 2] = (cell?.col ?? 0) + (rng() - 0.5) * jitter;
    init[l * 2 + 1] = (cell?.row ?? 0) + (rng() - 0.5) * jitter;
  }
  return init;
}

function fullLayout(
  sqlite: Database.Database,
  scope: string,
  version: string,
  ids: ReadonlyArray<string>,
  text: VectorSet,
  clip: VectorSet,
  readMs: number,
): PlaceResult {
  const computeBegan = performance.now();
  const rng = mulberry32(SEED);
  const d = text.dims || clip.dims;
  const n = ids.length;
  const scratch = new Float32Array(d);
  const vector = new Float32Array(d);
  /** Saves with both vectors carry the map, as #1062 found; with too few of those, any vector will do. */
  const both = ids.flatMap((_, i) =>
    text.has[i] === 1 && clip.has[i] === 1 ? [i] : [],
  );
  const any = ids.flatMap((_, i) =>
    text.has[i] === 1 || clip.has[i] === 1 ? [i] : [],
  );
  const landmarks = stride(
    both.length >= MIN_LAYOUT ? both : any,
    MAX_LANDMARKS,
  );
  const landmarkData = new Float32Array(landmarks.length * d);
  for (const [l, i] of landmarks.entries()) {
    fuse(i, text, clip, text.mean, clip.mean, scratch, vector);
    landmarkData.set(vector, l * d);
  }
  const k = Math.min(DIMS, landmarks.length - 1);
  const { mean: fusedMean, basis } = pca(
    landmarkData,
    landmarks.length,
    d,
    k,
    rng,
  );

  const reduced = new Float32Array(n * k);
  const hasReduced = new Uint8Array(n);
  const row = new Float32Array(k);
  for (const i of any) {
    if (!fuse(i, text, clip, text.mean, clip.mean, scratch, vector)) continue;
    projectOne(vector, fusedMean, basis, k, row);
    reduced.set(row, i * k);
    hasReduced[i] = 1;
  }
  const landmarkReduced = new Float32Array(landmarks.length * k);
  for (const [l, i] of landmarks.entries()) {
    landmarkReduced.set(reduced.subarray(i * k, i * k + k), l * k);
  }
  /**
   * A new model or method: the previous map seeds UMAP, so neighbourhoods keep their arrangement, and a similarity fit
   * below turns and scales the result onto it. Landmarks the old map lacks start at their nearest landmark that has one.
   */
  const previous = VersionRowSchema.safeParse(
    sqlite
      .prepare(
        "SELECT version FROM explore_layouts WHERE scope = ? AND version != ? ORDER BY created_at DESC LIMIT 1",
      )
      .get(scope, version),
  );
  const old = new Map(
    previous.success
      ? readPositions(sqlite, scope, previous.data.version)
          .filter((position) => position.reduced)
          .map((position) => [position.id, position])
      : [],
  );
  const init = seedFromOld(landmarks, ids, old, landmarkReduced, k, rng);
  const map = umap(landmarkReduced, landmarks.length, k, rng, {
    init,
    rate: init ? REFINE_RATE : 1,
  });

  /** Every other Save goes to the distance-weighted mean of its nearest landmarks on the map. */
  const targets = new Float64Array(n * 2);
  const isLandmark = new Uint8Array(n);
  for (const [l, i] of landmarks.entries()) {
    isLandmark[i] = 1;
    targets[i * 2] = map[l * 2] ?? 0;
    targets[i * 2 + 1] = map[l * 2 + 1] ?? 0;
  }
  const neighbourIndex = new Int32Array(NEIGHBOURS);
  const neighbourDistance = new Float32Array(NEIGHBOURS);
  for (let i = 0; i < n; i++) {
    if (hasReduced[i] !== 1 || isLandmark[i] === 1) continue;
    const found = nearest(
      reduced,
      i * k,
      landmarkReduced,
      landmarks.length,
      k,
      NEIGHBOURS,
      neighbourIndex,
      neighbourDistance,
    );
    let x = 0;
    let y = 0;
    let total = 0;
    for (let c = 0; c < found; c++) {
      const l = neighbourIndex[c] ?? 0;
      const weight = 1 / ((neighbourDistance[c] ?? 0) + 1e-3);
      x += (map[l * 2] ?? 0) * weight;
      y += (map[l * 2 + 1] ?? 0) * weight;
      total += weight;
    }
    targets[i * 2] = total > 0 ? x / total : 0;
    targets[i * 2 + 1] = total > 0 ? y / total : 0;
  }

  /** Scale so the core of the map (5th to 95th percentile on each axis) holds the cards at FILL, then pull far islands in. */
  const placedIndices = any.filter((i) => hasReduced[i] === 1);
  const xs = Float64Array.from(
    placedIndices,
    (i) => targets[i * 2] ?? 0,
  ).sort();
  const ys = Float64Array.from(
    placedIndices,
    (i) => targets[i * 2 + 1] ?? 0,
  ).sort();
  const midX = quantile(xs, 0.5);
  const midY = quantile(ys, 0.5);
  const spanX = Math.max(1e-6, quantile(xs, 0.95) - quantile(xs, 0.05));
  const spanY = Math.max(1e-6, quantile(ys, 0.95) - quantile(ys, 0.05));
  const scale = Math.sqrt(placedIndices.length / FILL / (spanX * spanY));
  const limitX = 0.8 * spanX * scale;
  const limitY = 0.8 * spanY * scale;
  for (const i of placedIndices) {
    targets[i * 2] = Math.max(
      -limitX,
      Math.min(limitX, ((targets[i * 2] ?? 0) - midX) * scale),
    );
    targets[i * 2 + 1] = Math.max(
      -limitY,
      Math.min(limitY, ((targets[i * 2 + 1] ?? 0) - midY) * scale),
    );
  }

  let aligned = 0;
  if (old.size > 0) {
    const pairs = placedIndices.flatMap((i) => {
      const was = old.get(ids[i] ?? "");
      return was ? [[i, was.col, was.row] as const] : [];
    });
    if (pairs.length >= 3) {
      const from = new Float64Array(pairs.length * 2);
      const to = new Float64Array(pairs.length * 2);
      for (const [p, [i, col, row]] of pairs.entries()) {
        from[p * 2] = targets[i * 2] ?? 0;
        from[p * 2 + 1] = targets[i * 2 + 1] ?? 0;
        to[p * 2] = col;
        to[p * 2 + 1] = row;
      }
      const transform = fitSimilarity(from, to);
      const moved = new Float64Array(placedIndices.length * 2);
      for (const [p, i] of placedIndices.entries()) {
        moved[p * 2] = targets[i * 2] ?? 0;
        moved[p * 2 + 1] = targets[i * 2 + 1] ?? 0;
      }
      applySimilarity(transform, moved);
      for (const [p, i] of placedIndices.entries()) {
        targets[i * 2] = moved[p * 2] ?? 0;
        targets[i * 2 + 1] = moved[p * 2 + 1] ?? 0;
      }
      aligned = pairs.length;
    }
  }

  /** Landmarks claim cells first, so the map's skeleton sits exactly where UMAP put it. */
  const occupancy = new Occupancy();
  const cols = new Int32Array(n);
  const rows = new Int32Array(n);
  const order = [
    ...landmarks,
    ...placedIndices.filter((i) => isLandmark[i] !== 1),
  ];
  for (const i of order) {
    const [col, row_] = occupancy.takeNearest(
      targets[i * 2] ?? 0,
      targets[i * 2 + 1] ?? 0,
    );
    cols[i] = col;
    rows[i] = row_;
  }
  const waiting = ids.flatMap((_, i) => (hasReduced[i] === 1 ? [] : [i]));
  const radius = ringRadius(
    order.map((i) => ({ col: cols[i] ?? 0, row: rows[i] ?? 0 })),
  );
  for (const [w, [col, row_]] of placePending(
    occupancy,
    radius,
    waiting.length,
  ).entries()) {
    const i = waiting[w] ?? 0;
    cols[i] = col;
    rows[i] = row_;
  }
  const computeMs = performance.now() - computeBegan;

  const writeBegan = performance.now();
  const insert = sqlite.prepare(
    "INSERT INTO explore_positions (scope, version, save_id, col, row, reduced) VALUES (?, ?, ?, ?, ?, ?)",
  );
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM explore_positions WHERE scope = ?").run(scope);
    sqlite.prepare("DELETE FROM explore_layouts WHERE scope = ?").run(scope);
    for (const [i, id] of ids.entries()) {
      insert.run(
        scope,
        version,
        id,
        cols[i] ?? 0,
        rows[i] ?? 0,
        hasReduced[i] === 1 ? bytes(reduced.subarray(i * k, i * k + k)) : null,
      );
    }
    sqlite
      .prepare(
        "INSERT INTO explore_layouts (scope, version, text_mean, clip_mean, fused_mean, basis, dims, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        scope,
        version,
        bytes(text.mean),
        bytes(clip.mean),
        bytes(fusedMean),
        bytes(basis),
        k,
        Date.now(),
      );
  })();
  return {
    full: true,
    placed: placedIndices.length,
    pending: waiting.length,
    aligned,
    readMs,
    computeMs,
    writeMs: performance.now() - writeBegan,
  };
}
