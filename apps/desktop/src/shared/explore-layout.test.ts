import { describe, expect, it } from "vitest";
import {
  blurhashColor,
  placeArrivals,
  spiralCell,
  spiralIndex,
} from "./explore-layout";
import type { ExploreCell } from "./explore-layout";

const key = ({ col, row }: ExploreCell) => `${col},${row}`;

function ring(index: number): number {
  const { col, row } = spiralCell(index);
  return Math.max(Math.abs(col), Math.abs(row));
}

describe("Explore spiral", () => {
  it("gives every index its own cell and maps back", () => {
    const seen = new Set<string>();
    for (let index = 0; index < 100_000; index++) {
      const cell = spiralCell(index);
      expect(spiralIndex(cell)).toBe(index);
      seen.add(key(cell));
    }
    expect(seen.size).toBe(100_000);
  });

  it("fills ring by ring around the origin, so the map stays square", () => {
    expect(spiralCell(0)).toEqual({ col: 0, row: 0 });
    expect(Array.from({ length: 9 }, (_, index) => ring(index))).toEqual([
      0, 1, 1, 1, 1, 1, 1, 1, 1,
    ]);
    expect(ring(9)).toBe(2);
    expect(ring(24)).toBe(2);
    expect(ring(25)).toBe(3);
    /** Neighbouring indices are neighbouring cells, so arrivals in order land side by side. */
    for (let index = 1; index < 2000; index++) {
      const a = spiralCell(index - 1);
      const b = spiralCell(index);
      expect(Math.abs(a.col - b.col) + Math.abs(a.row - b.row)).toBe(1);
    }
  });
});

describe("placeArrivals", () => {
  it("places a first map in spiral order from the origin", () => {
    expect(placeArrivals([], 4)).toEqual([0, 1, 2, 3].map(spiralCell));
  });

  it("places new Saves past the outermost cell without touching taken ones", () => {
    const first = placeArrivals([], 50);
    const later = placeArrivals(first, 30);
    const taken = new Set(first.map(key));
    expect(later.every((cell) => !taken.has(key(cell)))).toBe(true);
    /** Adding in two steps gives the same map as placing all 80 at once. */
    expect([...first, ...later]).toEqual(placeArrivals([], 80));
  });

  it("leaves a gap where a Save left instead of filling it", () => {
    const cells = placeArrivals([], 10);
    const kept = cells.filter((_, index) => index !== 4);
    const outermost = cells[9] ?? { col: 0, row: 0 };
    const arrivals = placeArrivals(kept, 1);
    expect(arrivals).toEqual([spiralCell(spiralIndex(outermost) + 1)]);
  });

  it("goes past a cell placed far out by hand", () => {
    const far = { col: 40, row: -3 };
    const [next] = placeArrivals([{ col: 0, row: 0 }, far], 1);
    expect(spiralIndex(next ?? far)).toBe(spiralIndex(far) + 1);
  });
});

describe("blurhashColor", () => {
  it("reads the average colour from the DC term", () => {
    /** Characters 2 to 5 of the blurhash reference image, "HV6n", are its DC term in base 83. */
    expect(blurhashColor("LEHV6nWB2yk8pyo0adR*.7kCMdnj")).toBe(0x97_96_95);
    expect(blurhashColor("00000000")).toBe(0);
  });

  it("returns -1 for a missing or malformed hash", () => {
    expect(blurhashColor(null)).toBe(-1);
    expect(blurhashColor("")).toBe(-1);
    expect(blurhashColor("LE")).toBe(-1);
    expect(blurhashColor("LEéV6nWB")).toBe(-1);
    expect(blurhashColor("L~~~~~WB")).toBe(-1);
  });
});
