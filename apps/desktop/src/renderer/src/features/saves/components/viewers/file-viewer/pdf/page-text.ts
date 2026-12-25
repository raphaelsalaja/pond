import type { PDFDocumentProxy } from "pdfjs-dist";

/** Reading a page's text costs far more than looking through it, so each open document keeps what it has read. */
const textByDocument = new WeakMap<PDFDocumentProxy, Map<number, string>>();

/** The page's text in lower case, ready to search. */
export async function searchablePageText(
  document: PDFDocumentProxy,
  pageNumber: number,
): Promise<string> {
  const pages = textByDocument.get(document) ?? new Map<number, string>();
  textByDocument.set(document, pages);
  const known = pages.get(pageNumber);
  if (known !== undefined) return known;
  const page = await document.getPage(pageNumber);
  const content = await page.getTextContent();
  const text = content.items
    .map((item) => ("str" in item ? item.str : ""))
    .join(" ")
    .toLocaleLowerCase();
  pages.set(pageNumber, text);
  return text;
}
