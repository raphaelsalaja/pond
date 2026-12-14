/**
 * Every page paints into one CSS highlight per name, so each keeps its own
 * ranges here and the highlight is drawn from all of them. Pages are told
 * apart by their document too, its loading task's `docId`, so two open
 * PDFs keep each other's.
 */
const painted = new Map<
  string,
  Map<string, Map<number, ReadonlyArray<Range>>>
>();

/** Names of the highlights the PDF viewer paints; styled with `::highlight()`. */
export const PDF_FIND_HIGHLIGHT = "pond-pdf-find";
export const PDF_EXCERPT_HIGHLIGHT = "pond-pdf-excerpt";

export function paintPageRanges(
  name: string,
  document: string,
  pageNumber: number,
  ranges: ReadonlyArray<Range>,
): void {
  const documents =
    painted.get(name) ?? new Map<string, Map<number, ReadonlyArray<Range>>>();
  const pages =
    documents.get(document) ?? new Map<number, ReadonlyArray<Range>>();
  if (ranges.length) pages.set(pageNumber, ranges);
  else pages.delete(pageNumber);
  if (pages.size) documents.set(document, pages);
  else documents.delete(document);
  painted.set(name, documents);
  if (!("highlights" in CSS)) return;
  const all = [...documents.values()].flatMap((each) =>
    [...each.values()].flat(),
  );
  if (all.length) CSS.highlights.set(name, new Highlight(...all));
  else CSS.highlights.delete(name);
}

/** The ranges a page of a document painted under `name`, for tests and for scrolling to them. */
export function pageRanges(
  name: string,
  document: string,
  pageNumber: number,
): ReadonlyArray<Range> {
  return painted.get(name)?.get(document)?.get(pageNumber) ?? [];
}
