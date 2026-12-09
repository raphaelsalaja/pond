import type { ExploreFacets } from "@shared/explore-layout";

/** The axes Explore can gather the map along, as the Gather by menu offers them. */
export type ExploreLens = "month" | "source" | "author" | "kind";

/** Each card's group, and the groups in the order they're laid out. */
export interface Grouping {
  /** Per card, its index in `groups`. */
  group: Int32Array;
  groups: Array<{ label: string; count: number }>;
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
