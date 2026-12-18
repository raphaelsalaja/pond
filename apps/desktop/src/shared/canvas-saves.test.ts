import { describe, expect, it } from "vitest";
import {
  PLAIN_LOOK,
  saveFlagsFor,
  saveHeightFor,
  saveSizeFor,
  stackSaves,
} from "./canvas-saves";

describe("Save cards on a Canvas", () => {
  it("land at the default card without settings", () => {
    expect(saveSizeFor("a", PLAIN_LOOK)).toEqual({ width: 240, height: 216 });
    expect(saveFlagsFor(PLAIN_LOOK)).toEqual({});
  });

  it("keep the image the same size when details are hidden", () => {
    const hidden = { ...PLAIN_LOOK, hideDetails: true };
    expect(saveSizeFor("a", hidden)).toEqual({ width: 240, height: 158 });
    expect(saveFlagsFor(hidden)).toEqual({ hideDetails: true });
  });

  it("stop at the Library's shapes and the smallest card", () => {
    expect(saveHeightFor(240, 0.1, 0)).toBe(600);
    expect(saveHeightFor(240, 10, 0)).toBe(120);
    expect(saveHeightFor(240, 1, 52)).toBe(292);
  });
});

describe("stacking Save cards", () => {
  it("fills rows in order when every card is as tall", () => {
    const sizes = Array.from({ length: 5 }, () => ({
      width: 240,
      height: 100,
    }));
    const { offsets, width, height } = stackSaves(sizes, 4, 40);
    expect(offsets).toEqual([
      { x: 0, y: 0 },
      { x: 280, y: 0 },
      { x: 560, y: 0 },
      { x: 840, y: 0 },
      { x: 0, y: 140 },
    ]);
    expect(width).toBe(1080);
    expect(height).toBe(240);
  });

  it("puts each card under the shortest column", () => {
    const sizes = [300, 100, 200, 120].map((height) => ({
      width: 240,
      height,
    }));
    const { offsets } = stackSaves(sizes, 2, 40);
    expect(offsets).toEqual([
      { x: 0, y: 0 },
      { x: 280, y: 0 },
      { x: 280, y: 140 },
      { x: 0, y: 340 },
    ]);
  });
});
