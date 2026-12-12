import type { ExploreLayout } from "@shared/explore-layout";
import { describe, expect, it } from "vitest";
import { movedCards, randomCard } from "./serendipity";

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
    placing: false,
  };
}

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
