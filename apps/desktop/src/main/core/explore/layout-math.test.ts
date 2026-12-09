import { describe, expect, it } from "vitest";
import {
  applySimilarity,
  fitSimilarity,
  mulberry32,
  nearest,
  Occupancy,
  pca,
  projectOne,
} from "./layout-math";

describe("fitSimilarity", () => {
  const points = Float64Array.from(
    { length: 40 },
    (_, index) => Math.sin(index * 1.7) * 10 + index,
  );

  it.each([
    ["a turn, scale and shift", false],
    ["a mirrored map", true],
  ])("recovers %s", (_, mirrored) => {
    const angle = 0.9;
    const scale = 2.5;
    const target = Float64Array.from(points);
    for (let i = 0; i < target.length; i += 2) {
      const x = (mirrored ? -1 : 1) * (target[i] ?? 0);
      const y = target[i + 1] ?? 0;
      target[i] = scale * (Math.cos(angle) * x - Math.sin(angle) * y) + 7;
      target[i + 1] = scale * (Math.sin(angle) * x + Math.cos(angle) * y) - 3;
    }
    const moved = Float64Array.from(points);
    applySimilarity(fitSimilarity(points, target), moved);
    for (const [i, value] of moved.entries()) {
      expect(value).toBeCloseTo(target[i] ?? 0, 6);
    }
  });
});

describe("nearest", () => {
  it("finds the same rows as a full scan, nearest first", () => {
    const rng = mulberry32(5);
    const d = 12;
    const m = 300;
    const base = Float32Array.from({ length: m * d }, () => rng());
    const query = Float32Array.from({ length: d }, () => rng());
    const indices = new Int32Array(5);
    const distances = new Float32Array(5);
    expect(nearest(query, 0, base, m, d, 5, indices, distances)).toBe(5);
    const all = Array.from({ length: m }, (_, b) => {
      let sum = 0;
      for (let c = 0; c < d; c++) {
        sum += ((query[c] ?? 0) - (base[b * d + c] ?? 0)) ** 2;
      }
      return { b, dist: Math.sqrt(sum) };
    }).sort((x, y) => x.dist - y.dist);
    expect([...indices]).toEqual(all.slice(0, 5).map((row) => row.b));
    for (const [c, value] of distances.entries()) {
      expect(value).toBeCloseTo(all[c]?.dist ?? 0, 4);
    }
  });
});

describe("pca", () => {
  it("finds the axis the data spreads along", () => {
    const rng = mulberry32(2);
    const d = 6;
    const n = 200;
    const data = new Float32Array(n * d);
    for (let i = 0; i < n; i++) {
      const t = rng() * 20 - 10;
      for (let j = 0; j < d; j++)
        data[i * d + j] = (j === 3 ? t : 0) + rng() * 0.1;
    }
    const { mean, basis } = pca(data, n, d, 1, rng);
    const out = new Float32Array(1);
    projectOne(Float32Array.from([0, 0, 0, 10, 0, 0]), mean, basis, 1, out);
    expect(Math.abs(Math.abs(basis[3] ?? 0) - 1)).toBeLessThan(1e-3);
    expect(Math.abs(out[0] ?? 0)).toBeGreaterThan(9);
  });
});

describe("Occupancy", () => {
  it("gives each point the free cell nearest it", () => {
    const grid = new Occupancy();
    expect(grid.takeNearest(0.2, -0.1)).toEqual([0, 0]);
    expect(grid.takeNearest(0.1, 0.1)).toEqual([0, 1]);
    expect(grid.takeNearest(0.4, 0)).toEqual([1, 0]);
    expect(grid.has(1, 0)).toBe(true);
    grid.release(1, 0);
    expect(grid.takeNearest(0.9, 0)).toEqual([1, 0]);
  });

  it("never hands out a cell twice", () => {
    const grid = new Occupancy();
    const cells = new Set(
      Array.from({ length: 500 }, () => grid.takeNearest(3, 3).join(",")),
    );
    expect(cells.size).toBe(500);
  });
});
