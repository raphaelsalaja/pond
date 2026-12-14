/**
 * Every page paints into one CSS highlight per name, so each keeps its own
 * ranges here and the highlight is drawn from all of them.
 */
const painted = new Map<string, Map<number, ReadonlyArray<Range>>>();

/** Names of the highlights the PDF viewer paints; styled with `::highlight()`. */
export const PDF_FIND_HIGHLIGHT = "pond-pdf-find";
export const PDF_EXCERPT_HIGHLIGHT = "pond-pdf-excerpt";

export function paintPageRanges(
  name: string,
  pageNumber: number,
  ranges: ReadonlyArray<Range>,
): void {
  const pages = painted.get(name) ?? new Map<number, ReadonlyArray<Range>>();
  if (ranges.length) pages.set(pageNumber, ranges);
  else pages.delete(pageNumber);
  painted.set(name, pages);
  if (!("highlights" in CSS)) return;
  const all = [...pages.values()].flat();
  if (all.length) CSS.highlights.set(name, new Highlight(...all));
  else CSS.highlights.delete(name);
}

/** The ranges a page painted under `name`, for tests and for scrolling to them. */
export function pageRanges(
  name: string,
  pageNumber: number,
): ReadonlyArray<Range> {
  return painted.get(name)?.get(pageNumber) ?? [];
}
