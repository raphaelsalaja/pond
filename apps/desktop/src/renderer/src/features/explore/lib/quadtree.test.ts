import { describe, expect, it } from "vitest";
import { buildQuadtree } from "./quadtree";

describe("Explore quadtree", () => {
  it("finds exactly the boxes a view rectangle meets", () => {
    const count = 100_000;
    const left = new Float32Array(count);
    const top = new Float32Array(count);
    let seed = 7;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let i = 0; i < count; i++) {
      left[i] = Math.floor(random() * 320) * 240;
      top[i] = Math.floor(random() * 320) * 240;
    }
    const tree = buildQuadtree(left, top, 200);
    const out = new Int32Array(count);
    for (const [x0, y0, x1, y1] of [
      [0, 0, 76_800, 76_800],
      [1000, 2000, 4000, 3500],
      [-500, -500, 100, 100],
      [50_000, 50_000, 60_000, 60_000],
      [7130, 990, 7131, 991],
    ] as const) {
      const found = new Set(out.subarray(0, tree.query(x0, y0, x1, y1, out)));
      const expected = new Set<number>();
      for (let i = 0; i < count; i++) {
        const x = left[i] ?? 0;
        const y = top[i] ?? 0;
        if (x <= x1 && x + 200 >= x0 && y <= y1 && y + 200 >= y0)
          expected.add(i);
      }
      expect(found).toEqual(expected);
    }
  });

  it("answers an empty map", () => {
    const tree = buildQuadtree(new Float32Array(0), new Float32Array(0), 200);
    expect(tree.query(0, 0, 100, 100, new Int32Array(0))).toBe(0);
  });
});
