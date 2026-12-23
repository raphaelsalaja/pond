import { normalize } from "../explore/layout-math";
import type { NeighborStore } from "./matchers/semantic";

const DIRECTIONS = 8;
/** More than the rounding by which a distance here and one from `sqlite-vec` can differ. */
const ROUNDING = 1e-5;
/** Reading this share of the vectors here costs less than one `sqlite-vec` search. */
const READ_SHARE = 1 / 8;

/**
 * Answers which vectors lie within `reach` of another, as `index` would, without a search of
 * `index` for each. It leaves out neighbors further away than `reach`.
 *
 * Two vectors are never further apart along one direction than they are in full, so any pair
 * whose projections differ by more than `reach` is ruled out without reading the vectors.
 * Sorting by one projection leaves a short run to look at, and seven more thin it out.
 *
 * `index` still answers when the result depends on how it breaks ties or rounds, and when the
 * projections rule out too little to be worth it. That keeps the results the same, and keeps a
 * Library of near-identical media from costing much more than searching `index` alone.
 */
export function createNearVectors(
  vectors: ReadonlyMap<string, Float32Array>,
  reach: number,
  index: NeighborStore,
): NeighborStore {
  const directions = pickDirections([...vectors.values()]);
  const project = (vector: ArrayLike<number>) =>
    directions.map((direction) => dot(vector, direction));

  const entries = Array.from(vectors, ([id, vector]) => ({
    id,
    vector,
    along: project(vector),
  })).sort((a, b) => (a.along[0] ?? 0) - (b.along[0] ?? 0));
  const count = entries.length;
  const width = directions.length;
  const sorted = Float64Array.from(entries, (entry) => entry.along[0] ?? 0);
  /** Each entry's projections sit together, so ruling one out reads a single cache line. */
  const along = Float64Array.from(entries.flatMap((entry) => entry.along));
  const margin = reach + ROUNDING;
  const readable = Math.floor(count * READ_SHARE);

  return {
    neighbors(vector, limit) {
      const at = project(vector);
      const start = at[0] ?? 0;
      const found: Array<{ id: string; distance: number }> = [];
      let read = 0;
      candidates: for (
        let position = firstAtLeast(sorted, start - margin);
        position < count && (sorted[position] ?? 0) <= start + margin;
        position += 1
      ) {
        const row = position * width;
        for (let other = 1; other < width; other += 1) {
          const gap = (along[row + other] ?? 0) - (at[other] ?? 0);
          if (gap > margin || gap < -margin) continue candidates;
        }
        const entry = entries[position];
        if (!entry) continue;
        read += 1;
        if (read > readable) return index.neighbors(vector, limit);
        const distance = distanceBetween(vector, entry.vector);
        if (distance > margin) continue;
        if (found.length === limit || distance > reach - ROUNDING) {
          return index.neighbors(vector, limit);
        }
        found.push({ id: entry.id, distance });
      }
      return found;
    },
  };
}

/** Unit vectors between entries far apart in the index. */
function pickDirections(
  vectors: ReadonlyArray<Float32Array>,
): Array<Float32Array> {
  const directions: Array<Float32Array> = [];
  const half = vectors.length >> 1;
  for (let index = 0; index < Math.min(DIRECTIONS, half); index += 1) {
    const step = Math.floor((index * half) / DIRECTIONS);
    const from = vectors[step];
    const to = vectors[step + half];
    if (!from || !to) continue;
    const unit = from.map((value, at) => value - (to[at] ?? 0));
    if (normalize(unit)) directions.push(unit);
  }
  return directions;
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let index = 0; index < b.length; index += 1) {
    sum += (a[index] ?? 0) * (b[index] ?? 0);
  }
  return sum;
}

function distanceBetween(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let index = 0; index < b.length; index += 1) {
    const gap = (a[index] ?? 0) - (b[index] ?? 0);
    sum += gap * gap;
  }
  return Math.sqrt(sum);
}

function firstAtLeast(sorted: Float64Array, value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? 0) < value) low = middle + 1;
    else high = middle;
  }
  return low;
}
