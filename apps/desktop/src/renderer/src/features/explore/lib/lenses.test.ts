import { describe, expect, it } from "vitest";
import { cardFacets, groupCards } from "./lenses";
import type { CardFacets } from "./lenses";

const names = {
  month: (savedAt: number) =>
    new Date(savedAt).toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
    }),
  source: (id: string) => id.toUpperCase(),
  kind: (key: string) => `Kind ${key}`,
  none: {
    month: "No Date",
    source: "No Source",
    author: "No Author",
    kind: "Other",
  },
  otherAuthors: "Other Authors",
};

function pack(values: Array<string | undefined>) {
  const labels = [...new Set(values.filter((v) => v !== undefined))];
  return {
    labels,
    of: Int32Array.from(values, (v) =>
      v === undefined ? -1 : labels.indexOf(v),
    ),
  };
}

function facets(
  entries: Array<{
    at?: number;
    source?: string;
    author?: string;
    kind?: string;
  }>,
): CardFacets {
  return {
    savedAt: Float64Array.from(entries, (e) => e.at ?? Number.NaN),
    source: pack(entries.map((e) => e.source)),
    author: pack(entries.map((e) => e.author)),
    kind: pack(entries.map((e) => e.kind)),
  };
}

describe("groupCards", () => {
  it("runs months newest first, with undated Saves last", () => {
    const grouping = groupCards(
      "month",
      facets([
        { at: Date.UTC(2025, 0, 10) },
        { at: Date.UTC(2026, 4, 2) },
        {},
        { at: Date.UTC(2025, 0, 20) },
      ]),
      names,
    );
    expect(grouping.groups.map((g) => [g.label, g.count])).toEqual([
      ["May 2026", 1],
      ["January 2025", 2],
      ["No Date", 1],
    ]);
    expect([...grouping.group]).toEqual([1, 0, 2, 1]);
  });

  it("runs sources and kinds largest first, under their display names", () => {
    const sources = groupCards(
      "source",
      facets([{ source: "web" }, { source: "x" }, { source: "x" }]),
      names,
    );
    expect(sources.groups.map((g) => g.label)).toEqual(["X", "WEB"]);
    const kinds = groupCards("kind", facets([{ kind: "image" }, {}]), names);
    expect(kinds.groups.map((g) => g.label)).toEqual(["Kind image", "Other"]);
  });

  it("keeps the 24 most saved authors and gathers the rest together", () => {
    const entries = Array.from({ length: 30 }, (_, i) => ({ author: `A${i}` }));
    entries.push({ author: "A0" }, { author: "A1" });
    const grouping = groupCards("author", facets(entries), names);
    expect(grouping.groups).toHaveLength(25);
    expect(grouping.groups.slice(0, 2).map((g) => [g.label, g.count])).toEqual([
      ["A0", 2],
      ["A1", 2],
    ]);
    expect(grouping.groups.at(-1)).toEqual({
      label: "Other Authors",
      count: 6,
    });
  });
});

describe("cardFacets", () => {
  it("lines facets up with the scene's cards and marks Saves it hasn't heard of", () => {
    const lined = cardFacets(["b", "new", "a"], {
      ids: ["a", "b"],
      savedAt: Float64Array.of(1, 2),
      source: { labels: ["web"], of: Int32Array.of(0, -1) },
      author: { labels: [], of: Int32Array.of(-1, -1) },
      kind: { labels: ["image", "link"], of: Int32Array.of(1, 0) },
    });
    expect([...lined.savedAt]).toEqual([2, Number.NaN, 1]);
    expect([...lined.source.of]).toEqual([-1, -1, 0]);
    expect([...lined.kind.of]).toEqual([0, -1, 1]);
  });
});
