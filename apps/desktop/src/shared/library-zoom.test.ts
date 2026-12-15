import { describe, expect, it } from "vitest";
import { peekRect } from "./library-zoom";

describe("peekRect", () => {
  it("covers the strip left of the next card, without the gap", () => {
    expect(peekRect({ width: 1000, height: 800 })).toEqual({
      x: 0,
      y: 92,
      width: 149,
      height: 512,
    });
  });

  it("widens the gap with the interface zoom", () => {
    expect(peekRect({ width: 1000, height: 800 }, 1.5).width).toBe(134);
  });

  it("is empty when the window is too narrow to show the last Library", () => {
    expect(peekRect({ width: 100, height: 800 }).width).toBe(0);
  });
});
