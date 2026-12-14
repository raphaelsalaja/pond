import { readFile, stat } from "node:fs/promises";
import { z } from "zod";

/** Bump when extraction changes, so every PDF is read again. */
export const PDF_TEXT_VERSION = 1;
/** Search and recall need the words, not the whole book; a cap keeps each search row small. */
const PDF_TEXT_MAX_CHARS = 100_000;
const PDF_TEXT_MAX_PAGES = 500;
/** pdf.js holds the whole file in memory, so larger files are skipped rather than read. */
const PDF_TEXT_MAX_BYTES = 64 * 1024 * 1024;

export type PdfTextStatus = "ok" | "empty" | "too-large" | "locked";

export interface PdfTextResult {
  status: PdfTextStatus;
  text?: string;
}

interface PdfTextLimits {
  maxChars: number;
  maxPages: number;
  maxBytes: number;
}

const DEFAULT_LIMITS: PdfTextLimits = {
  maxChars: PDF_TEXT_MAX_CHARS,
  maxPages: PDF_TEXT_MAX_PAGES,
  maxBytes: PDF_TEXT_MAX_BYTES,
};

async function loadPdfjs() {
  /** A bundled pdf.js cannot find its worker file, so it runs the worker code on this thread instead. */
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  Reflect.set(globalThis, "pdfjsWorker", worker);
  return import("pdfjs-dist/legacy/build/pdf.mjs");
}

/** pdf.js mixes text runs with marked-content markers, which carry no `str`. */
const TextItemsSchema = z.array(
  z.union([
    z.object({ str: z.string(), hasEOL: z.boolean().optional() }),
    z.object({}).transform(() => null),
  ]),
);

function pageText(items: ReadonlyArray<unknown>): string {
  let text = "";
  for (const item of TextItemsSchema.parse(items)) {
    if (!item) continue;
    text += item.str;
    text += item.hasEOL ? "\n" : " ";
  }
  return text
    .replaceAll(/[^\S\n]+/g, " ")
    .replaceAll(/ ?\n ?/g, "\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Reads the text layer of a PDF page by page, stopping at the page and character caps.
 * Scanned PDFs have no text layer and come back empty.
 */
export async function extractPdfText(
  path: string,
  limits: Partial<PdfTextLimits> = {},
): Promise<PdfTextResult> {
  const { maxChars, maxPages, maxBytes } = { ...DEFAULT_LIMITS, ...limits };
  if ((await stat(path)).size > maxBytes) return { status: "too-large" };
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await readFile(path)),
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    let document;
    try {
      document = await task.promise;
    } catch (error) {
      if (error instanceof Error && error.name === "PasswordException") {
        return { status: "locked" };
      }
      throw error;
    }
    const pages: Array<string> = [];
    let length = 0;
    const last = Math.min(document.numPages, maxPages);
    for (let number = 1; number <= last && length < maxChars; number += 1) {
      const page = await document.getPage(number);
      try {
        const content = await page.getTextContent();
        const text = pageText(content.items);
        if (text) {
          pages.push(text);
          length += text.length + 2;
        }
      } finally {
        page.cleanup();
      }
    }
    const text = pages.join("\n\n").slice(0, maxChars).trim();
    return text ? { status: "ok", text } : { status: "empty" };
  } finally {
    await task.destroy();
  }
}

/** The text of one page, 1-based, as `extractPdfText` reads it; null when the file has no such page. */
export async function readPdfPageText(
  path: string,
  pageNumber: number,
): Promise<string | null> {
  if ((await stat(path)).size > PDF_TEXT_MAX_BYTES) return null;
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await readFile(path)),
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const document = await task.promise;
    if (pageNumber < 1 || pageNumber > document.numPages) return null;
    const page = await document.getPage(pageNumber);
    try {
      return pageText((await page.getTextContent()).items);
    } finally {
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
}
