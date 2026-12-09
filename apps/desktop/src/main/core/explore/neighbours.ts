import type Database from "better-sqlite3";
import { z } from "zod";

const ReducedRowSchema = z.object({
  id: z.string(),
  reduced: z.instanceof(Uint8Array),
});

/** One scope's placed Saves and their reduced vectors, packed `dims` floats per Save. */
interface ReducedSet {
  ids: Array<string>;
  index: Map<string, number>;
  data: Float32Array;
  dims: number;
}

/** Read once per index, scope and map version, and dropped whenever a placement may have written new vectors. */
const cache = new Map<string, ReducedSet>();

function cacheKey(dbPath: string, scope: string, version: string): string {
  return `${dbPath}|${scope}|${version}`;
}

/** Forgets a scope's vectors after its map changed, so the next neighbourhood reads the new ones. */
export function forgetNeighbours(dbPath: string, scope: string): void {
  for (const key of cache.keys()) {
    if (key.startsWith(`${dbPath}|${scope}|`)) cache.delete(key);
  }
}

function readReduced(
  sqlite: Database.Database,
  scope: string,
  version: string,
): ReducedSet {
  const key = cacheKey(sqlite.name, scope, version);
  const cached = cache.get(key);
  if (cached) return cached;
  const rows = z
    .array(ReducedRowSchema)
    .parse(
      sqlite
        .prepare(
          "SELECT save_id AS id, reduced FROM explore_positions WHERE scope = ? AND version = ? AND reduced IS NOT NULL",
        )
        .all(scope, version),
    );
  const dims = (rows[0]?.reduced.byteLength ?? 0) / 4;
  const usable = rows.filter((row) => row.reduced.byteLength === dims * 4);
  const data = new Float32Array(usable.length * dims);
  for (const [i, row] of usable.entries()) {
    data.set(
      new Float32Array(
        row.reduced.buffer.slice(
          row.reduced.byteOffset,
          row.reduced.byteOffset + row.reduced.byteLength,
        ),
      ),
      i * dims,
    );
  }
  const ids = usable.map((row) => row.id);
  const set: ReducedSet = {
    ids,
    index: new Map(ids.map((id, i) => [id, i])),
    data,
    dims,
  };
  cache.set(key, set);
  return set;
}

/**
 * The Saves nearest in meaning to `saveId` on one map, closest first, read from the reduced vectors that placed them.
 * Empty when the Save has no reduced vector yet: it waits in the ring with no neighbourhood.
 */
export function exploreNeighbours(
  sqlite: Database.Database,
  scope: string,
  version: string,
  saveId: string,
  count: number,
): Array<string> {
  const set = readReduced(sqlite, scope, version);
  const self = set.index.get(saveId);
  if (self === undefined || count <= 0 || set.dims === 0) return [];
  const { data, dims } = set;
  const origin = self * dims;
  const best: Array<number> = [];
  const bestDistance: Array<number> = [];
  for (let other = 0; other < set.ids.length; other++) {
    if (other === self) continue;
    let distance = 0;
    const at = other * dims;
    for (let d = 0; d < dims; d++) {
      const delta = (data[at + d] ?? 0) - (data[origin + d] ?? 0);
      distance += delta * delta;
    }
    if (best.length === count && distance >= (bestDistance.at(-1) ?? 0)) {
      continue;
    }
    /** Insertion into a short sorted list: `count` is a dozen, so this beats a heap. */
    let slot = bestDistance.length;
    while (slot > 0 && (bestDistance[slot - 1] ?? 0) > distance) slot--;
    best.splice(slot, 0, other);
    bestDistance.splice(slot, 0, distance);
    if (best.length > count) {
      best.pop();
      bestDistance.pop();
    }
  }
  return best.map((other) => set.ids[other] ?? "");
}
