import { describe, expect, it } from "vitest";
import { layoutPreviewGrid, PREVIEW_GRID_MIN_ROW } from "./layout";

const BOUNDS = { width: 1168, height: 720 };

function entries(aspects: ReadonlyArray<number>) {
  return aspects.map((aspect, index) => ({ id: `save-${index}`, aspect }));
}

const MIXED = [1.5, 0.66, 1, 1.78, 0.4, 2.5, 0.7, 1.33];

describe("layoutPreviewGrid", () => {
  it.each([
    ["a pair", [1.5, 0.66]],
    ["a mixed selection", MIXED],
    ["a scrolling selection", Array.from({ length: 30 }, () => MIXED).flat()],
  ])("keeps the shape of every Save in %s", (_, aspects) => {
    const { items } = layoutPreviewGrid(entries(aspects), BOUNDS);
    expect(items.map((item) => item.id)).toEqual(
      entries(aspects).map((entry) => entry.id),
    );
    for (const [index, item] of items.entries()) {
      expect(item.width / item.height).toBeCloseTo(aspects[index] ?? 0);
      expect(item.left).toBeGreaterThanOrEqual(0);
      expect(item.left + item.width).toBeLessThanOrEqual(BOUNDS.width + 0.01);
    }
  });

  it("fits a small selection on one screen", () => {
    const layout = layoutPreviewGrid(entries(MIXED), BOUNDS);
    expect(layout.totalHeight).toBeLessThanOrEqual(BOUNDS.height);
    expect(layout.items[0]?.height).toBeGreaterThan(PREVIEW_GRID_MIN_ROW);
  });

  it("uses the room two rows give three landscape Saves", () => {
    const { items } = layoutPreviewGrid(entries([1.5, 1.5, 1.5]), BOUNDS);
    expect(new Set(items.map((item) => item.top)).size).toBe(2);
    expect(items[0]?.height).toBeGreaterThan(340);
  });

  it("scrolls once the rows would get too small", () => {
    const layout = layoutPreviewGrid(
      entries(Array.from({ length: 200 }, () => 1.5)),
      BOUNDS,
    );
    expect(layout.totalHeight).toBeGreaterThan(BOUNDS.height);
    expect(layout.items[0]?.height).toBeGreaterThan(PREVIEW_GRID_MIN_ROW);
  });

  it("scrolls while there are more Saves to load", () => {
    const some = entries([1, 1, 1]);
    expect(layoutPreviewGrid(some, BOUNDS, true).width).toBe(BOUNDS.width);
    expect(layoutPreviewGrid(some, BOUNDS).width).toBeLessThan(BOUNDS.width);
  });

  it("lays out nothing without Saves", () => {
    expect(layoutPreviewGrid([], BOUNDS).items).toEqual([]);
  });
});
