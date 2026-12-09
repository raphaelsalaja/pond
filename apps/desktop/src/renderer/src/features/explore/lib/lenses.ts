import type { ExploreFacets } from "@shared/explore-layout";
import type { ExploreArrangement } from "./scene";

/** The axes Explore can gather the map along, as the Gather by menu offers them. */
export type ExploreLens = "month" | "source" | "author" | "kind";

/** Each card's group, and the groups in the order they're laid out. */
export interface Grouping {
  /** Per card, its index in `groups`. */
  group: Int32Array;
  groups: Array<{ label: string; count: number }>;
}

/** One gathered group's block, in cells: its label sits in the row above `row`. */
export interface GatheredBlock {
  label: string;
  count: number;
  col: number;
  row: number;
  cols: number;
  rows: number;
}

export interface Gathered extends ExploreArrangement {
  blocks: Array<GatheredBlock>;
}

/** Facet values per card in the scene's order, -1 where a Save has none or arrived after the facets were read. */
export interface CardFacets {
  savedAt: Float64Array;
  source: { labels: Array<string>; of: Int32Array };
  author: { labels: Array<string>; of: Int32Array };
  kind: { labels: Array<string>; of: Int32Array };
}

/** Lines `facets` up with the scene's cards, by Save id. */
export function cardFacets(
  ids: ReadonlyArray<string>,
  facets: ExploreFacets,
): CardFacets {
  const at = new Map(facets.ids.map((id, i) => [id, i]));
  const pick = (of: Int32Array) =>
    Int32Array.from(ids, (id) => of[at.get(id) ?? -1] ?? -1);
  return {
    savedAt: Float64Array.from(
      ids,
      (id) => facets.savedAt[at.get(id) ?? -1] ?? Number.NaN,
    ),
    source: { labels: facets.source.labels, of: pick(facets.source.of) },
    author: { labels: facets.author.labels, of: pick(facets.author.of) },
    kind: { labels: facets.kind.labels, of: pick(facets.kind.of) },
  };
}

/** Authors beyond this many, by number of Saves, share one group, so a long tail doesn't scatter into specks. */
const MOST_AUTHORS = 24;

interface GroupNames {
  month: (savedAt: number) => string;
  source: (id: string) => string;
  kind: (key: string) => string;
  none: Record<ExploreLens, string>;
  otherAuthors: string;
}

/**
 * Sorts cards into groups along a lens. Months run newest first; sources, authors and kinds run largest first, then by
 * name. Saves with no value gather last, under `names.none`.
 */
export function groupCards(
  lens: ExploreLens,
  facets: CardFacets,
  names: GroupNames,
): Grouping {
  const count = facets.savedAt.length;
  const keys = new Array<string>(count);
  const labels = new Map<string, string>();
  const order = new Map<string, number>();
  const NONE = "\u0000none";
  const OTHER = "\u0000other";
  labels.set(NONE, names.none[lens]);
  labels.set(OTHER, names.otherAuthors);
  if (lens === "month") {
    for (let card = 0; card < count; card++) {
      const savedAt = facets.savedAt[card] ?? Number.NaN;
      if (!Number.isFinite(savedAt)) {
        keys[card] = NONE;
        continue;
      }
      const date = new Date(savedAt);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      keys[card] = key;
      if (!labels.has(key)) labels.set(key, names.month(savedAt));
    }
  } else {
    const { labels: values, of } = facets[lens];
    for (let card = 0; card < count; card++) {
      const value = values[of[card] ?? -1];
      keys[card] = value === undefined ? NONE : value;
      if (value !== undefined && !labels.has(value)) {
        labels.set(
          value,
          lens === "source"
            ? names.source(value)
            : lens === "kind"
              ? names.kind(value)
              : value,
        );
      }
    }
  }
  const sizes = new Map<string, number>();
  for (const key of keys) sizes.set(key, (sizes.get(key) ?? 0) + 1);
  if (lens === "author") {
    const ranked = [...sizes]
      .filter(([key]) => key !== NONE)
      .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const kept = new Set(ranked.slice(0, MOST_AUTHORS).map(([key]) => key));
    if (ranked.length > MOST_AUTHORS) {
      for (let card = 0; card < count; card++) {
        const key = keys[card] ?? NONE;
        if (key !== NONE && !kept.has(key)) keys[card] = OTHER;
      }
      sizes.clear();
      for (const key of keys) sizes.set(key, (sizes.get(key) ?? 0) + 1);
    }
  }
  const rank = (key: string) => (key === NONE ? 2 : key === OTHER ? 1 : 0);
  const sorted = [...sizes.keys()].toSorted((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (lens === "month") return b.localeCompare(a);
    return (
      (sizes.get(b) ?? 0) - (sizes.get(a) ?? 0) ||
      (labels.get(a) ?? a).localeCompare(labels.get(b) ?? b)
    );
  });
  for (const [i, key] of sorted.entries()) order.set(key, i);
  return {
    group: Int32Array.from(keys, (key) => order.get(key) ?? 0),
    groups: sorted.map((key) => ({
      label: labels.get(key) ?? key,
      count: sizes.get(key) ?? 0,
    })),
  };
}

/** Empty cells between blocks, across and down, besides the row each block's label takes. */
const GAP = 1;

/**
 * Packs each group into a block about as wide as it is tall and sets the blocks in rows, left to right in the groups'
 * order, as a page of labelled sections centred on the origin. Inside a block cards keep the order their map cells read
 * in, row by row, so neighbours on the map stay near each other.
 */
export function gatherCells(
  grouping: Grouping,
  home: { cols: Int32Array; rows: Int32Array },
): Gathered {
  const count = grouping.group.length;
  const members = grouping.groups.map(() => new Array<number>());
  for (let card = 0; card < count; card++)
    members[grouping.group[card] ?? 0]?.push(card);
  const sizes = members.map((list) => {
    const cols = Math.max(2, Math.ceil(Math.sqrt(list.length)));
    return { cols, rows: Math.max(1, Math.ceil(list.length / cols)) };
  });
  const area = sizes.reduce(
    (sum, size) => sum + (size.cols + GAP) * (size.rows + 1 + GAP),
    0,
  );
  const width = Math.max(
    Math.ceil(Math.sqrt(area) * 1.25),
    ...sizes.map((size) => size.cols),
  );
  const blocks: Array<GatheredBlock> = [];
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const [g, size] of sizes.entries()) {
    if (x > 0 && x + size.cols > width) {
      x = 0;
      y += shelf + GAP;
      shelf = 0;
    }
    const group = grouping.groups[g];
    blocks.push({
      label: group?.label ?? "",
      count: group?.count ?? 0,
      col: x,
      row: y + 1,
      cols: size.cols,
      rows: size.rows,
    });
    x += size.cols + GAP;
    shelf = Math.max(shelf, size.rows + 1);
  }
  const spanX = Math.max(...blocks.map((b) => b.col + b.cols), 1);
  const spanY = y + shelf;
  const dx = -Math.floor(spanX / 2);
  const dy = -Math.floor(spanY / 2);
  const cols = new Int32Array(count);
  const rows = new Int32Array(count);
  for (const [g, list] of members.entries()) {
    const block = blocks[g];
    if (!block) continue;
    block.col += dx;
    block.row += dy;
    list.sort(
      (a, b) =>
        (home.rows[a] ?? 0) - (home.rows[b] ?? 0) ||
        (home.cols[a] ?? 0) - (home.cols[b] ?? 0),
    );
    for (const [slot, card] of list.entries()) {
      cols[card] = block.col + (slot % block.cols);
      rows[card] = block.row + Math.floor(slot / block.cols);
    }
  }
  return { cols, rows, blocks };
}

/** What the Filter menu narrows the map to: Saves of any of `kinds` from any of `sources`; an empty set allows all. */
export interface ExploreFilter {
  kinds: ReadonlySet<string>;
  sources: ReadonlySet<string>;
}

export const NO_FILTER: ExploreFilter = {
  kinds: new Set(),
  sources: new Set(),
};

/** 1 for each card the filter keeps, or null when it keeps everything. */
export function shownBy(
  facets: CardFacets,
  filter: ExploreFilter,
): Uint8Array | null {
  if (filter.kinds.size === 0 && filter.sources.size === 0) return null;
  const count = facets.savedAt.length;
  const shown = new Uint8Array(count);
  const keeps = (
    allowed: ReadonlySet<string>,
    facet: CardFacets["kind"],
    card: number,
  ) =>
    allowed.size === 0 || allowed.has(facet.labels[facet.of[card] ?? -1] ?? "");
  for (let card = 0; card < count; card++) {
    shown[card] =
      keeps(filter.kinds, facets.kind, card) &&
      keeps(filter.sources, facets.source, card)
        ? 1
        : 0;
  }
  return shown;
}

/** A facet's values with how many cards have each, most first. */
export function facetChoices(
  facet: CardFacets["kind"],
): Array<{ value: string; count: number }> {
  const counts = new Array<number>(facet.labels.length).fill(0);
  for (const at of facet.of) if (at >= 0) counts[at] = (counts[at] ?? 0) + 1;
  return facet.labels
    .map((value, i) => ({ value, count: counts[i] ?? 0 }))
    .filter((choice) => choice.count > 0)
    .toSorted((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}
