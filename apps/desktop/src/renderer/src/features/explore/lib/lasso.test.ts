import { describe, expect, it } from "vitest";
import { insideLoop, loopCatches, loopReach } from "./lasso";

const square = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];

describe("Explore lasso", () => {
  it("knows a point inside the loop from one outside it", () => {
    expect(insideLoop(square, 50, 50)).toBe(true);
    expect(insideLoop(square, 150, 50)).toBe(false);
  });

  it("catches cards it surrounds, overlaps or crosses, and leaves the rest", () => {
    expect(
      loopCatches(square, { left: 40, top: 40, width: 10, height: 10 }),
    ).toBe(true);
    expect(
      loopCatches(square, { left: 90, top: 90, width: 40, height: 40 }),
    ).toBe(true);
    expect(
      loopCatches(square, { left: -150, top: 40, width: 140, height: 10 }),
    ).toBe(false);
    expect(
      loopCatches([...square, { x: -20, y: 45 }], {
        left: -150,
        top: 40,
        width: 190,
        height: 10,
      }),
    ).toBe(true);
    expect(
      loopCatches(square, { left: 200, top: 200, width: 10, height: 10 }),
    ).toBe(false);
  });

  it("needs three points to catch anything", () => {
    expect(
      loopCatches(square.slice(0, 2), {
        left: 0,
        top: 0,
        width: 100,
        height: 100,
      }),
    ).toBe(false);
  });

  it("boxes the loop for a quadtree query", () => {
    expect(loopReach(square)).toEqual({ x: 50, y: 50, reach: 50 });
  });
});
