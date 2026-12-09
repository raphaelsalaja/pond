import type Database from "better-sqlite3";
import { z } from "zod";
import { normalize } from "./layout-math";

/**
 * One kind of Save vector for the Saves of a scope, normalized and stored as int8 with a per-row scale. 100,000 Saves
 * of 768 dimensions take 77 MB this way instead of 307 MB, and rounding moves a unit vector by under 0.5%.
 */
export interface VectorSet {
  dims: number;
  has: Uint8Array;
  data: Int8Array;
  scale: Float32Array;
  /** Mean of the normalized vectors this set holds; zeros when it holds none. */
  mean: Float32Array;
  count: number;
}

export type VectorKind = "text" | "clip";

const TABLES = { text: "save_text_vec", clip: "save_clip_vec" } as const;
const MODEL_COLUMNS = { text: "embedding_model", clip: "clip_model" } as const;

const DimsSchema = z.object({ dimensions: z.number().int().positive() });
const ShadowRowSchema = z.object({
  id: z.string(),
  chunk: z.number().int(),
  offset: z.number().int(),
});
const ChunkSchema = z.object({ vectors: z.instanceof(Uint8Array) });
const VecRowSchema = z.object({
  id: z.string(),
  embedding: z.instanceof(Uint8Array),
});
const NameSchema = z.object({ name: z.string() });

/** Copies row `i` of `set` into `out` as floats. Returns false when the Save has no vector of this kind. */
export function readVector(
  set: VectorSet,
  i: number,
  out: Float32Array,
): boolean {
  if (set.has[i] !== 1) return false;
  const scale = set.scale[i] ?? 0;
  const offset = i * set.dims;
  for (let j = 0; j < set.dims; j++)
    out[j] = (set.data[offset + j] ?? 0) * scale;
  return true;
}

function emptySet(count: number, dims: number): VectorSet {
  return {
    dims,
    has: new Uint8Array(count),
    data: new Int8Array(count * dims),
    scale: new Float32Array(count),
    mean: new Float32Array(dims),
    count: 0,
  };
}

function store(
  set: VectorSet,
  i: number,
  vector: Float32Array,
  sum: Float64Array,
) {
  if (!normalize(vector)) return;
  let max = 0;
  for (const value of vector) max = Math.max(max, Math.abs(value));
  const scale = max / 127 || 1;
  const offset = i * set.dims;
  for (let j = 0; j < set.dims; j++) {
    set.data[offset + j] = Math.round((vector[j] ?? 0) / scale);
    sum[j] = (sum[j] ?? 0) + (vector[j] ?? 0);
  }
  set.scale[i] = scale;
  if (set.has[i] !== 1) set.count++;
  set.has[i] = 1;
}

function tableNames(sqlite: Database.Database, prefix: string): Set<string> {
  return new Set(
    z
      .array(NameSchema)
      .parse(
        sqlite
          .prepare("SELECT name FROM sqlite_master WHERE name LIKE ?")
          .all(`${prefix}%`),
      )
      .map((row) => row.name),
  );
}

/**
 * Reads straight from sqlite-vec's shadow tables, where vectors sit in chunks of packed float32. That's 24 times
 * faster than scanning the `vec0` table (236 ms against 5.7 s for 100,000 rows) and needs no extension. Returns false
 * when the tables aren't laid out as sqlite-vec 0.1 lays them out, so the caller can take the slow path.
 */
function readShadow(
  sqlite: Database.Database,
  kind: VectorKind,
  model: string,
  index: ReadonlyMap<string, number>,
  set: VectorSet,
  sum: Float64Array,
): boolean {
  const table = TABLES[kind];
  const names = tableNames(sqlite, table);
  if (!names.has(`${table}_rowids`) || !names.has(`${table}_vector_chunks00`)) {
    return false;
  }
  const rows = z.array(ShadowRowSchema).safeParse(
    sqlite
      .prepare(
        `SELECT r.id AS id, r.chunk_id AS chunk, r.chunk_offset AS offset
             FROM ${table}_rowids r JOIN saves s ON s.id = r.id
            WHERE s.${MODEL_COLUMNS[kind]} = ?
            ORDER BY r.chunk_id`,
      )
      .all(model),
  );
  if (!rows.success) return false;
  const chunk = sqlite.prepare(
    `SELECT vectors FROM ${table}_vector_chunks00 WHERE rowid = ?`,
  );
  const vector = new Float32Array(set.dims);
  const bytes = set.dims * 4;
  let current = -1;
  let blob: Uint8Array | null = null;
  for (const row of rows.data) {
    const i = index.get(row.id);
    if (i === undefined) continue;
    if (row.chunk !== current) {
      const parsed = ChunkSchema.safeParse(chunk.get(row.chunk));
      if (!parsed.success) return false;
      blob = parsed.data.vectors;
      current = row.chunk;
    }
    if (!blob || (row.offset + 1) * bytes > blob.byteLength) return false;
    const view = new DataView(
      blob.buffer,
      blob.byteOffset + row.offset * bytes,
      bytes,
    );
    for (let j = 0; j < set.dims; j++) vector[j] = view.getFloat32(j * 4, true);
    store(set, i, vector, sum);
  }
  return true;
}

/** The public way through the `vec0` table, for a sqlite-vec whose shadow tables changed. Needs the extension. */
function readVec0(
  sqlite: Database.Database,
  kind: VectorKind,
  model: string,
  index: ReadonlyMap<string, number>,
  set: VectorSet,
  sum: Float64Array,
): void {
  const table = TABLES[kind];
  const vector = new Float32Array(set.dims);
  for (const raw of sqlite
    .prepare(
      `SELECT v.save_id AS id, v.embedding AS embedding
         FROM ${table} v JOIN saves s ON s.id = v.save_id
        WHERE s.${MODEL_COLUMNS[kind]} = ?`,
    )
    .iterate(model)) {
    const row = VecRowSchema.safeParse(raw);
    if (!row.success) continue;
    const i = index.get(row.data.id);
    if (i === undefined || row.data.embedding.byteLength !== set.dims * 4) {
      continue;
    }
    const view = new DataView(
      row.data.embedding.buffer,
      row.data.embedding.byteOffset,
      row.data.embedding.byteLength,
    );
    for (let j = 0; j < set.dims; j++) vector[j] = view.getFloat32(j * 4, true);
    store(set, i, vector, sum);
  }
}

/**
 * The current model's vectors of one kind for the Saves in `index` (id to position), read from the vector index.
 * Vectors made by another model share the 768-d shape, so rows count only when the Save's model column matches.
 */
export function readVectors(
  sqlite: Database.Database,
  kind: VectorKind,
  model: string,
  index: ReadonlyMap<string, number>,
  count: number,
): VectorSet {
  let raw: unknown;
  try {
    raw = sqlite
      .prepare("SELECT dimensions FROM vec_meta WHERE kind = ?")
      .get(kind);
  } catch {
    /** No vector index in this Library: every Save waits off the map. */
    return emptySet(count, 0);
  }
  const dims = DimsSchema.safeParse(raw);
  if (!dims.success) return emptySet(count, 0);
  const set = emptySet(count, dims.data.dimensions);
  const sum = new Float64Array(set.dims);
  if (!readShadow(sqlite, kind, model, index, set, sum)) {
    set.has.fill(0);
    set.count = 0;
    sum.fill(0);
    try {
      readVec0(sqlite, kind, model, index, set, sum);
    } catch {
      /** Without sqlite-vec the table can't be read at all; these Saves wait off the map as if unembedded. */
      return emptySet(count, set.dims);
    }
  }
  for (let j = 0; j < set.dims; j++) {
    set.mean[j] = set.count > 0 ? (sum[j] ?? 0) / set.count : 0;
  }
  return set;
}
