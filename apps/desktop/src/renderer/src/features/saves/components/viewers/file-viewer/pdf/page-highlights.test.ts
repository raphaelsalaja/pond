import { describe, expect, it } from "vitest";
import {
  PDF_FIND_HIGHLIGHT,
  pageRanges,
  paintPageRanges,
} from "./page-highlights";

describe("a PDF page's highlights", () => {
  it("keeps another open PDF's ranges on the same page", () => {
    const first = "d0";
    const second = "d1";
    const range = document.createRange();
    paintPageRanges(PDF_FIND_HIGHLIGHT, first, 1, [range]);
    paintPageRanges(PDF_FIND_HIGHLIGHT, second, 1, [document.createRange()]);
    paintPageRanges(PDF_FIND_HIGHLIGHT, second, 1, []);
    expect(pageRanges(PDF_FIND_HIGHLIGHT, first, 1)).toEqual([range]);
    expect(pageRanges(PDF_FIND_HIGHLIGHT, second, 1)).toEqual([]);
    paintPageRanges(PDF_FIND_HIGHLIGHT, first, 1, []);
  });
});
