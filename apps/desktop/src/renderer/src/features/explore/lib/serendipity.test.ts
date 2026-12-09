import type { ExploreLayout } from "@shared/explore-layout";
import { describe, expect, it } from "vitest";
import { movedCards, randomCard, shuffledCells } from "./serendipity";

/** A fixed sequence, so the order a shuffle picks is the same every run. */
function sequence(...values: Array<number>): () => number {
  let i = 0;
  return () => values[i++ % values.length] ?? 0;
}

function layout(cells: Record<string, [number, number]>): ExploreLayout {
  const ids = Object.keys(cells);
  return {
    scope: "library",
    version: "v",
    ids,
    cols: Int32Array.from(ids.map((id) => cells[id]?.[0] ?? 0)),
    rows: Int32Array.from(ids.map((id) => cells[id]?.[1] ?? 0)),
    aspects: new Float32Array(ids.length),
    colors: new Int32Array(ids.length).fill(-1),
    waiting: 0,
    arranging: false,
  };
}

describe("shuffledCells", () => {
  it("gives every card its own cell in a square around the origin", () => {
    const { cols, rows } = shuffledCells(10, sequence(0.9, 0.1, 0.5, 0.3, 0.7));
    const cells = new Set([...cols].map((col, i) => `${col},${rows[i]}`));
    expect(cells.size).toBe(10);
    for (const col of cols) expect(Math.abs(col)).toBeLessThanOrEqual(2);
    for (const row of rows) expect(Math.abs(row)).toBeLessThanOrEqual(2);
  });

  it("deals a different order from a different draw", () => {
    const a = shuffledCells(16, sequence(0.1, 0.8, 0.4));
    const b = shuffledCells(16, sequence(0.7, 0.2, 0.9));
    expect([...a.cols, ...a.rows]).not.toEqual([...b.cols, ...b.rows]);
  });
});

describe("randomCard", () => {
  it("never picks the card it's told to leave", () => {
    for (const draw of [0, 0.25, 0.5, 0.75, 0.999]) {
      expect(randomCard(4, () => draw, 2)).not.toBe(2);
    }
    expect(randomCard(4, () => 0.999, 3)).toBe(2);
  });

  it("has nothing to pick on an empty map", () => {
    expect(randomCard(0, () => 0.5)).toBe(-1);
    expect(randomCard(1, () => 0.5, 0)).toBe(0);
  });
});

describe("movedCards", () => {
  const before = layout({ a: [0, 0], b: [1, 0], c: [0, 1] });

  it("counts none when Saves arrive beside the map", () => {
    expect(
      movedCards(
        before,
        layout({ a: [0, 0], b: [1, 0], c: [0, 1], d: [1, 1] }),
      ),
    ).toBe(0);
  });

  it("counts none when a Save leaves", () => {
    expect(movedCards(before, layout({ a: [0, 0], c: [0, 1] }))).toBe(0);
  });

  it("counts every Save that changed cell", () => {
    expect(
      movedCards(before, layout({ a: [2, 2], b: [1, 0], c: [3, 3] })),
    ).toBe(2);
  });
});
