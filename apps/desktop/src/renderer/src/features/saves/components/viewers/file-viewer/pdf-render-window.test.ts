import { describe, expect, it } from "vitest";
import {
  clampPdfZoom,
  pdfPageWidth,
  pdfRenderWindow,
  setPdfPageNear,
  stepPdfZoom,
} from "./pdf-render-window";

describe("pdfRenderWindow", () => {
  it("draws the current page and its neighbors", () => {
    expect([...pdfRenderWindow(new Set(), 5, 20)]).toEqual([4, 5, 6]);
  });

  it("bounds the window at the document edges", () => {
    expect([...pdfRenderWindow(new Set(), 1, 2)]).toEqual([1, 2]);
    expect([...pdfRenderWindow(new Set(), 2, 2)]).toEqual([1, 2]);
  });

  it("keeps every page near the viewport drawn", () => {
    expect(
      [...pdfRenderWindow(new Set([3, 4, 5, 6]), 4, 10)].sort((a, b) => a - b),
    ).toEqual([3, 4, 5, 6]);
  });

  it("drops pages left behind instead of keeping every visited page", () => {
    let near: ReadonlySet<number> = new Set();
    for (let page = 1; page <= 200; page += 1) {
      near = setPdfPageNear(near, page, true);
      near = setPdfPageNear(near, page - 2, false);
    }
    const drawn = pdfRenderWindow(near, 200, 200);
    expect([...drawn].sort((a, b) => a - b)).toEqual([199, 200]);
  });

  it("ignores pages outside the document", () => {
    expect([...pdfRenderWindow(new Set([0, 12]), 1, 10)]).toEqual([1, 2]);
  });
});

describe("setPdfPageNear", () => {
  it("returns the same set when nothing changes", () => {
    const near = new Set([2]);
    expect(setPdfPageNear(near, 2, true)).toBe(near);
    expect(setPdfPageNear(near, 3, false)).toBe(near);
  });

  it("adds and removes pages without mutating the input", () => {
    const near = new Set([2]);
    expect([...setPdfPageNear(near, 3, true)]).toEqual([2, 3]);
    expect([...setPdfPageNear(near, 2, false)]).toEqual([]);
    expect([...near]).toEqual([2]);
  });
});

describe("PDF viewport controls", () => {
  it("clamps and steps zoom without floating point drift", () => {
    expect(stepPdfZoom(1, 1)).toBe(1.1);
    expect(stepPdfZoom(1.1, -1)).toBe(1);
    expect(clampPdfZoom(0.1)).toBe(0.5);
    expect(clampPdfZoom(9)).toBe(2.5);
  });

  it("reserves room for thumbnails and fits a page to the viewport", () => {
    expect(
      pdfPageWidth({
        containerWidth: 1000,
        containerHeight: 700,
        pageAspectRatio: 8.5 / 11,
        thumbnailsOpen: true,
        fitMode: "width",
        zoom: 1,
      }),
    ).toBe(820);
    expect(
      pdfPageWidth({
        containerWidth: 1000,
        containerHeight: 700,
        pageAspectRatio: 8.5 / 11,
        thumbnailsOpen: false,
        fitMode: "page",
        zoom: 1,
      }),
    ).toBe(504);
  });
});
