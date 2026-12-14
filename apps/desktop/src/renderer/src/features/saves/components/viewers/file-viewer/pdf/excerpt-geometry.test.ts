import { afterEach, describe, expect, it } from "vitest";
import {
  pageSelection,
  rectBetween,
  toPageRect,
  toShownRect,
} from "./excerpt-geometry";

afterEach(() => {
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
});

describe("PDF Excerpt geometry", () => {
  it("makes the same rectangle whichever way it is dragged", () => {
    const dragged = rectBetween({ x: 0.6, y: 0.5 }, { x: 0.2, y: 0.1 });
    expect(dragged.x).toBeCloseTo(0.2);
    expect(dragged.y).toBeCloseTo(0.1);
    expect(dragged.w).toBeCloseTo(0.4);
    expect(dragged.h).toBeCloseTo(0.4);
    expect(rectBetween({ x: -1, y: 0 }, { x: 2, y: 1 })).toEqual({
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
  });

  it("keeps a region drawn on a rotated page where it is on the page itself", () => {
    const shown = { x: 0.5, y: 0, w: 0.5, h: 0.25 };
    for (const rotation of [0, 90, 180, 270]) {
      const stored = toPageRect(shown, rotation);
      const back = toShownRect(stored, rotation);
      expect(back.x).toBeCloseTo(shown.x);
      expect(back.y).toBeCloseTo(shown.y);
      expect(back.w).toBeCloseTo(shown.w);
      expect(back.h).toBeCloseTo(shown.h);
    }
    /** The top right of a page turned a quarter clockwise is its top left. */
    const stored = toPageRect(shown, 90);
    expect(stored.x).toBeCloseTo(0);
    expect(stored.y).toBeCloseTo(0);
    expect(stored.w).toBeCloseTo(0.25);
    expect(stored.h).toBeCloseTo(0.5);
  });

  it("reads a selection on one page with the words either side", () => {
    const layer = document.createElement("div");
    layer.innerHTML =
      "<span>The study found </span><span>the effect held</span><span> in every group.</span>";
    const other = document.createElement("div");
    other.innerHTML = "<span>Another page.</span>";
    document.body.append(layer, other);
    const layerOf = (node: Node) =>
      layer.contains(node)
        ? { layer, page: 4 }
        : other.contains(node)
          ? { layer: other, page: 5 }
          : null;

    const middle = layer.children[1]?.firstChild;
    if (!middle) throw new Error("No text");
    const range = document.createRange();
    range.setStart(middle, 4);
    range.setEnd(middle, 10);
    window.getSelection()?.addRange(range);
    expect(pageSelection(window.getSelection(), layerOf)).toEqual({
      page: 4,
      quote: {
        exact: "effect",
        prefix: "The study found the ",
        suffix: " held in every group.",
      },
      position: { start: 20, end: 26 },
    });

    const across = document.createRange();
    across.setStart(middle, 0);
    const elsewhere = other.firstChild?.firstChild;
    if (!elsewhere) throw new Error("No text");
    across.setEnd(elsewhere, 3);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(across);
    expect(pageSelection(window.getSelection(), layerOf)).toBeNull();
  });
});
