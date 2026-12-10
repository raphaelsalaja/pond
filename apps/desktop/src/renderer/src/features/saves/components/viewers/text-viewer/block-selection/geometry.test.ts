import { describe, expect, it } from "vitest";
import {
  clipRectangle,
  normalizeRectangle,
  rectanglesIntersect,
  sameStrings,
} from "./geometry";

describe("block selection geometry", () => {
  it("normalizes rectangles dragged in any direction", () => {
    expect(normalizeRectangle({ x: 20, y: 30 }, { x: 5, y: 10 })).toEqual({
      left: 5,
      top: 10,
      width: 15,
      height: 20,
    });
  });

  it("uses strict edge intersection like the Library marquee", () => {
    const block = { left: 10, top: 10, width: 20, height: 20 };
    expect(
      rectanglesIntersect(block, { left: 0, top: 0, width: 11, height: 11 }),
    ).toBe(true);
    expect(
      rectanglesIntersect(block, { left: 0, top: 0, width: 10, height: 10 }),
    ).toBe(false);
  });

  it("clips the visible rectangle to the scrolling viewport", () => {
    expect(
      clipRectangle(
        { left: 20, top: 20, width: 100, height: 100 },
        { left: 0, top: 50, right: 90, bottom: 200 },
      ),
    ).toEqual({ left: 20, top: 50, width: 70, height: 70 });
  });

  it("compares key lists by value", () => {
    expect(sameStrings(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameStrings(["a", "b"], ["b", "a"])).toBe(false);
  });
});
