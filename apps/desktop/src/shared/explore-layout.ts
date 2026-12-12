/**
 * Explore's grid. Every Save in a scope owns one cell, placed by meaning so related Saves sit together with whitespace
 * between neighbourhoods. A cell, once given, never moves: new Saves take free cells beside their nearest neighbours.
 * Saves with no vector yet wait in a square ring around the map and move in once, when their vector arrives. Cells live in
 * the Library index as derived data, keyed by scope and by the embedding models that placed them.
 */

export interface ExploreCell {
  col: number;
  row: number;
}

/**
 * One Explore map as main sends it: one entry per Save in every column, oldest first. Numbers travel as typed arrays,
 * which IPC copies as flat bytes, so a 100,000-Save map costs a few megabytes rather than 400,000 boxed numbers.
 */
export interface ExploreLayout {
  scope: string;
  /** The layout method and both embedding models that placed these cells. */
  version: string;
  ids: Array<string>;
  cols: Int32Array;
  rows: Int32Array;
  /** Width over height from the Save's media, or 0 when unknown. */
  aspects: Float32Array;
  /** Average colour as 0xRRGGBB, or -1 when the Save has no blurhash yet. */
  colors: Int32Array;
  /** Saves in the ring around the map, waiting for a vector before they can be placed by meaning. */
  waiting: number;
  /**
   * The scope's map is being laid out for the first time: these cells are a stand-in spiral, and asking again without
   * `quick` returns the real map once it is ready.
   */
  arranging: boolean;
  /**
   * The scope has a real map and these are its cells, but Saves arrived or vectors completed since it was laid out and
   * a fresh placement is still running: unplaced Saves stand in a spiral for now, and asking again without `quick`
   * returns the corrected map once the run finishes.
   */
  placing: boolean;
}

/** One value per Save, packed: `labels` holds each distinct value once and `of[i]` indexes it, or is -1 for none. */
export interface ExploreFacet {
  labels: Array<string>;
  of: Int32Array;
}

/**
 * What a scope's map can be gathered and filtered by, one entry per Save on it in no set order: when it was saved (ms
 * since the epoch), its source id, its author and its kind (the Library's Type key, such as `image` or `link`).
 */
export interface ExploreFacets {
  ids: Array<string>;
  savedAt: Float64Array;
  source: ExploreFacet;
  author: ExploreFacet;
  kind: ExploreFacet;
}

export interface ExploreQueryInputs {
  /** `quick` answers at once with a stand-in while a first map is laid out; see `ExploreLayout.arranging`. */
  "explore.layout": { folderId?: string; quick?: boolean };
  /** The Saves nearest in meaning to `saveId` on the scope's map, closest first. */
  "explore.neighbours": { saveId: string; folderId?: string; count?: number };
  /** Every Save on the scope's map with what Explore can gather and filter it by. */
  "explore.facets": { folderId?: string };
}

export interface ExploreQueryResults {
  "explore.layout": ExploreLayout;
  "explore.neighbours": { ids: Array<string> };
  "explore.facets": ExploreFacets;
}

export function exploreScope(folderId?: string): string {
  return folderId ? `folder:${folderId}` : "library";
}

/**
 * The cell at a spiral index. Index 0 is the origin; ring k holds 8k cells, starting just below its top-right corner and
 * running down the right side, left along the bottom, up the left side and right along the top.
 */
export function spiralCell(index: number): ExploreCell {
  if (index <= 0) return { col: 0, row: 0 };
  const ring = Math.ceil((Math.sqrt(index + 1) - 1) / 2);
  const side = 2 * ring;
  const step = index - (2 * ring - 1) ** 2;
  if (step < side) return { col: ring, row: -ring + 1 + step };
  if (step < 2 * side) return { col: ring - 1 - (step - side), row: ring };
  if (step < 3 * side) return { col: -ring, row: ring - 1 - (step - 2 * side) };
  return { col: -ring + 1 + (step - 3 * side), row: -ring };
}

export function spiralIndex({ col, row }: ExploreCell): number {
  const ring = Math.max(Math.abs(col), Math.abs(row));
  if (ring === 0) return 0;
  const side = 2 * ring;
  const start = (2 * ring - 1) ** 2;
  if (col === ring && row > -ring) return start + row + ring - 1;
  if (row === ring) return start + side + ring - 1 - col;
  if (col === -ring) return start + 2 * side + ring - 1 - row;
  return start + 3 * side + col + ring - 1;
}

const BASE83 =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

/** A blurhash's DC term, which is the image's average colour as 0xRRGGBB, or -1 for a missing or malformed hash. */
export function blurhashColor(hash: string | null | undefined): number {
  if (!hash || hash.length < 6) return -1;
  let value = 0;
  for (const char of hash.slice(2, 6)) {
    const digit = BASE83.indexOf(char);
    if (digit < 0) return -1;
    value = value * 83 + digit;
  }
  return value <= 0xff_ff_ff ? value : -1;
}
