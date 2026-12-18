import { describe, expect, it } from "vitest";
import {
  comparePositions,
  isPositionKey,
  keyBetween,
  keysBetween,
} from "./position-keys";

function sorted(keys: ReadonlyArray<string>): boolean {
  return keys.every((key, index) => index === 0 || keys[index - 1]! < key);
}

describe("position keys", () => {
  it("puts a key between two others, or before or after one", () => {
    expect(keyBetween(null, null)).toBe("V");
    expect(keyBetween("V", "W")).toBe("VV");
    expect(keyBetween(null, "1")).toBe("0V");
    expect(keyBetween("z", null)).toBe("zV");
    for (const [low, high] of [
      ["V", "W"],
      ["V1", "V2"],
      ["0V", "1"],
      ["a", "aV"],
      ["zz", null],
      [null, "01"],
    ] as const) {
      const key = keyBetween(low, high);
      expect(isPositionKey(key)).toBe(true);
      expect([low ?? "", key, high ?? "~"]).toEqual(
        [low ?? "", key, high ?? "~"].sort(),
      );
      expect(new Set([low, key, high]).size).toBe(3);
    }
  });

  it("refuses keys that are out of order or not keys", () => {
    expect(() => keyBetween("W", "V")).toThrow(RangeError);
    expect(() => keyBetween("V", "V")).toThrow(RangeError);
    expect(() => keyBetween("V0", null)).toThrow(RangeError);
    expect(() => keyBetween("V-", null)).toThrow(RangeError);
  });

  it("keeps finding room after many moves to the same place", () => {
    let low: string | null = null;
    let high: string | null = "V";
    const keys: Array<string> = [];
    for (let move = 0; move < 500; move += 1) {
      const key = keyBetween(low, high);
      keys.push(key);
      if (move % 2) low = key;
      else high = key;
    }
    expect(keys.every(isPositionKey)).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);

    let first = "V";
    for (let move = 0; move < 300; move += 1) first = keyBetween(null, first);
    expect(first.length).toBeLessThan(60);
  });

  it("gives many keys in order, short and the same every time", () => {
    const keys = keysBetween(null, null, 5000);
    expect(keys).toHaveLength(5000);
    expect(sorted(keys)).toBe(true);
    expect(Math.max(...keys.map((key) => key.length))).toBeLessThanOrEqual(4);
    expect(keysBetween(null, null, 5000)).toEqual(keys);

    const inside = keysBetween("a", "b", 10);
    expect(sorted(["a", ...inside, "b"])).toBe(true);
    expect(keysBetween("a", "b", 0)).toEqual([]);
  });

  it("orders equal keys by id", () => {
    const entries = [
      { id: "b", key: "V" },
      { id: "a", key: "V" },
      { id: "c", key: "F" },
    ];
    expect(entries.sort(comparePositions).map(({ id }) => id)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });
});
