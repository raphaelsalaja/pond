import { describe, expect, it } from "vitest";
import {
  cardFacets,
  facetChoices,
  gatherCells,
  groupCards,
  shownBy,
} from "./lenses";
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

const home = (count: number) => ({
  cols: Int32Array.from({ length: count }, (_, i) => i % 10),
  rows: Int32Array.from({ length: count }, (_, i) => Math.floor(i / 10)),
});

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

describe("gatherCells", () => {
  it("gives every card its own cell, inside its group's block, and keeps blocks apart", () => {
    const entries = Array.from({ length: 200 }, (_, i) => ({
      source: ["a", "b", "c", "d"][i % 7 === 0 ? 0 : i % 4],
    }));
    const grouping = groupCards("source", facets(entries), names);
    const gathered = gatherCells(grouping, home(200));
    const cells = new Set<string>();
    for (let card = 0; card < 200; card++) {
      const col = gathered.cols[card] ?? 0;
      const row = gathered.rows[card] ?? 0;
      cells.add(`${col},${row}`);
      const block = gathered.blocks[grouping.group[card] ?? 0];
      expect(block).toBeDefined();
      if (!block) continue;
      expect(col).toBeGreaterThanOrEqual(block.col);
      expect(col).toBeLessThan(block.col + block.cols);
      expect(row).toBeGreaterThanOrEqual(block.row);
      expect(row).toBeLessThan(block.row + block.rows);
    }
    expect(cells.size).toBe(200);
    for (const a of gathered.blocks) {
      for (const b of gathered.blocks) {
        if (a === b) continue;
        /** Each block's label row is part of it, so the label never sits on another block's cards. */
        const apart =
          a.col + a.cols <= b.col ||
          b.col + b.cols <= a.col ||
          a.row + a.rows <= b.row - 1 ||
          b.row + b.rows <= a.row - 1;
        expect(apart).toBe(true);
      }
    }
  });

  it("keeps cards in the order their map cells read in", () => {
    const grouping = groupCards(
      "kind",
      facets(Array.from({ length: 4 }, () => ({ kind: "image" }))),
      names,
    );
    const gathered = gatherCells(grouping, {
      cols: Int32Array.of(5, 0, 3, 1),
      rows: Int32Array.of(0, 2, 1, 0),
    });
    const slot = (card: number) =>
      (gathered.rows[card] ?? 0) * 100 + (gathered.cols[card] ?? 0);
    expect([0, 1, 2, 3].toSorted((a, b) => slot(a) - slot(b))).toEqual([
      3, 0, 2, 1,
    ]);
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

describe("shownBy", () => {
  const lined = facets([
    { kind: "image", source: "web" },
    { kind: "video", source: "web" },
    { kind: "image", source: "x" },
    {},
  ]);

  it("keeps everything with no filter", () => {
    expect(shownBy(lined, { kinds: new Set(), sources: new Set() })).toBeNull();
  });

  it("keeps cards matching any chosen kind and any chosen source", () => {
    expect([
      ...(shownBy(lined, { kinds: new Set(["image"]), sources: new Set() }) ??
        []),
    ]).toEqual([1, 0, 1, 0]);
    expect([
      ...(shownBy(lined, {
        kinds: new Set(["image", "video"]),
        sources: new Set(["web"]),
      }) ?? []),
    ]).toEqual([1, 1, 0, 0]);
  });

  it("counts each choice, most first", () => {
    expect(facetChoices(lined.kind)).toEqual([
      { value: "image", count: 2 },
      { value: "video", count: 1 },
    ]);
  });
});
