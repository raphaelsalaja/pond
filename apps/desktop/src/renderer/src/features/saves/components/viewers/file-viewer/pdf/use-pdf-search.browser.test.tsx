import { PDFWorker, getDocument } from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { letterPdf } from "@/shared/test/letter-pdf";
import { usePdfSearch } from "./use-pdf-search";
import type { PdfSearch } from "./use-pdf-search";

const PAGE_COUNT = 12;

let root: Root;
let worker: PDFWorker;
let task: PDFDocumentLoadingTask;
let pdf: PDFDocumentProxy;
let search: PdfSearch;
let shown: Array<number>;

const goToPage = (page: number) => {
  shown.push(page);
};

function Viewer({ document }: { document: PDFDocumentProxy }) {
  const current = usePdfSearch(document, goToPage);
  useEffect(() => {
    search = current;
  }, [current]);
  return null;
}

beforeEach(async () => {
  shown = [];
  worker = PDFWorker.create({
    port: new Worker(pdfWorkerUrl, { type: "module" }),
  });
  task = getDocument({ data: letterPdf(PAGE_COUNT), worker });
  pdf = await task.promise;
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Viewer document={pdf} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  await task.destroy();
  worker.destroy();
});

async function find(words: string): Promise<Array<number>> {
  await act(async () => search.setSearchQuery(words));
  await act(async () => search.runSearch());
  return search.searchResults;
}

it("reads each page's text once, however many searches follow", async () => {
  const read = vi.spyOn(pdf, "getPage");
  expect(await find("1")).toEqual([1, 10, 11, 12]);
  expect(read).toHaveBeenCalledTimes(PAGE_COUNT);
  expect(await find("2")).toEqual([2, 12]);
  expect(await find("nowhere")).toEqual([]);
  expect(read).toHaveBeenCalledTimes(PAGE_COUNT);
  expect(shown).toEqual([1, 2]);
});

it("searches the document that is open now", async () => {
  await find("12");
  const shorter = getDocument({ data: letterPdf(3), worker });
  const document = await shorter.promise;
  await act(async () => root.render(<Viewer document={document} />));
  expect(await find("12")).toEqual([]);
  expect(await find("3")).toEqual([3]);
  await shorter.destroy();
});
