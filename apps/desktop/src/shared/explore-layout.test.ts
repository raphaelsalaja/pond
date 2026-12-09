import { describe, expect, it } from "vitest";
import { blurhashColor, spiralCell, spiralIndex } from "./explore-layout";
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
