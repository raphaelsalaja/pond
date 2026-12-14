import { isHTMLTag } from "@pond/ui/dom";
import { PDFWorker, getDocument } from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PendingReveal } from "@/features/excerpts";
import { PdfPages } from ".";
import type { PdfRegion } from ".";
import {
  PDF_EXCERPT_HIGHLIGHT,
  PDF_FIND_HIGHLIGHT,
  pageRanges,
} from "../page-highlights";

const PAGE_COUNT = 40;

/** Writes a PDF of blank letter pages, each with its number drawn on it. */
function letterPdf(pageCount: number): Uint8Array {
  const objects: Array<string> = [];
  const pageIds = Array.from(
    { length: pageCount },
    (_, index) => 4 + index * 2,
  );
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  for (const [index, id] of pageIds.entries()) {
    const stream = `BT /F1 48 Tf 72 700 Td (${index + 1}) Tj ET`;
    objects[id] =
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`;
    objects[id + 1] =
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  let body = "%PDF-1.4\n";
  const offsets: Array<number> = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = body.length;
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    body += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

let host: HTMLDivElement;
let root: Root;
let worker: PDFWorker;
let task: PDFDocumentLoadingTask;
let pdf: PDFDocumentProxy;

beforeEach(async () => {
  worker = PDFWorker.create({
    port: new Worker(pdfWorkerUrl, { type: "module" }),
  });
  task = getDocument({ data: letterPdf(PAGE_COUNT), worker });
  pdf = await task.promise;
  host = document.createElement("div");
  host.style.height = "600px";
  host.style.overflowY = "auto";
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  await task.destroy();
  worker.destroy();
});

function drawnPages(): Array<number> {
  return [...host.querySelectorAll("canvas")].flatMap((canvas) =>
    canvas.width > 0 ? [Number(canvas.closest("figure")?.dataset.pdfPage)] : [],
  );
}

function figure(pageNumber: number): HTMLElement {
  const page = host.querySelector(`[data-pdf-page="${pageNumber}"]`);
  if (!isHTMLTag(page, "figure")) throw new Error(`Missing page ${pageNumber}`);
  return page;
}

async function render(
  currentPage: number,
  find = "",
  more: {
    picking?: boolean;
    onRegion?: (region: PdfRegion) => void;
    reveal?: PendingReveal | null;
  } = {},
) {
  await act(async () => {
    root.render(
      <PdfPages
        document={pdf}
        width={400}
        rotation={0}
        fallbackAspectRatio={612 / 792}
        currentPage={currentPage}
        scrollRoot={host}
        find={find}
        {...more}
      />,
    );
  });
}

const revealOnPage1: PendingReveal = {
  saveId: "s",
  excerptId: "e",
  asset: "paper.pdf",
  quote: null,
  hint: null,
  page: 1,
  rect: null,
  span: null,
};

it("picks a region dragged on a page, as part of the page shown", async () => {
  const picked: Array<PdfRegion> = [];
  await render(1, "", {
    picking: true,
    onRegion: (region) => picked.push(region),
  });
  await vi.waitFor(() => expect(drawnPages()).toContain(1));
  const picker = figure(1).querySelector('[role="application"]');
  if (!isHTMLTag(picker, "div")) throw new Error("No picker");
  const box = picker.getBoundingClientRect();
  const at = (x: number, y: number) => ({
    bubbles: true,
    pointerId: 1,
    button: 0,
    clientX: box.left + box.width * x,
    clientY: box.top + box.height * y,
  });
  for (const [type, x, y] of [
    ["pointerdown", 0.75, 0.5],
    ["pointermove", 0.25, 0.25],
    ["pointerup", 0.25, 0.25],
  ] as const) {
    await act(async () => {
      picker.dispatchEvent(new PointerEvent(type, at(x, y)));
    });
  }
  expect(picked).toHaveLength(1);
  const [region] = picked;
  expect(region?.page).toBe(1);
  expect(region?.rect.x).toBeCloseTo(0.25, 1);
  expect(region?.rect.w).toBeCloseTo(0.5, 1);
  expect(region?.rect.h).toBeCloseTo(0.25, 1);
  expect(region?.canvas?.width).toBeGreaterThan(0);
});

it("shows a kept passage and a kept region on their page", async () => {
  await render(1, "", {
    reveal: { ...revealOnPage1, quote: { exact: "1", prefix: "", suffix: "" } },
  });
  await vi.waitFor(() =>
    expect(pageRanges(PDF_EXCERPT_HIGHLIGHT, 1).map(String)).toEqual(["1"]),
  );
  await render(1, "", {
    reveal: { ...revealOnPage1, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
  });
  expect(pageRanges(PDF_EXCERPT_HIGHLIGHT, 1)).toEqual([]);
  const mark = figure(1).querySelector<HTMLElement>("[class*='mark']");
  expect(mark?.style.left).toBe("10%");
  expect(mark?.style.height).toBe("40%");
});

it("lays the page's text over the drawing so it can be selected and found", async () => {
  await render(1, "1");
  await vi.waitFor(() =>
    expect(figure(1).querySelector("span")?.textContent).toBe("1"),
  );
  const word = figure(1).querySelector("span");
  if (!word) throw new Error("No text on page 1");
  expect(getComputedStyle(word).userSelect).toBe("text");
  const selection = window.getSelection();
  selection?.selectAllChildren(word);
  expect(selection?.toString()).toBe("1");

  await vi.waitFor(() =>
    expect(pageRanges(PDF_FIND_HIGHLIGHT, 1).map(String)).toEqual(["1"]),
  );
  await render(1, "");
  expect(pageRanges(PDF_FIND_HIGHLIGHT, 1)).toEqual([]);
});

it("draws only the pages near the viewport", async () => {
  await render(1);
  await vi.waitFor(() => expect(drawnPages()).toContain(1));
  expect(host.querySelectorAll("figure")).toHaveLength(PAGE_COUNT);
  expect(drawnPages().length).toBeLessThan(6);
});

it("keeps the number of drawn pages flat while scrolling to the end", async () => {
  await render(1);
  await vi.waitFor(() => expect(drawnPages()).toContain(1));
  const firstCanvas = figure(1).querySelector("canvas");

  let mostDrawn = 0;
  for (let page = 2; page <= PAGE_COUNT; page += 1) {
    host.scrollTop = figure(page).offsetTop;
    await render(page);
    await vi.waitFor(() => expect(drawnPages()).toContain(page));
    mostDrawn = Math.max(mostDrawn, host.querySelectorAll("canvas").length);
  }

  /** The viewport plus a viewport of margin each way holds about five pages. */
  expect(mostDrawn).toBeLessThanOrEqual(8);
  expect(figure(1).querySelector("canvas")).toBeNull();
  expect(firstCanvas?.width).toBe(0);
  expect(firstCanvas?.height).toBe(0);
});

it("draws a released page again when you scroll back", async () => {
  await render(1);
  await vi.waitFor(() => expect(drawnPages()).toContain(1));
  host.scrollTop = figure(PAGE_COUNT).offsetTop;
  await render(PAGE_COUNT);
  await vi.waitFor(() => expect(drawnPages()).not.toContain(1));

  host.scrollTop = 0;
  await render(1);
  await vi.waitFor(() => expect(drawnPages()).toContain(1));
});

it("keeps a released page's height so the scroll position holds", async () => {
  await render(1);
  await vi.waitFor(() => expect(drawnPages()).toContain(1));
  const drawnHeight = figure(1).offsetHeight;

  host.scrollTop = figure(PAGE_COUNT).offsetTop;
  await render(PAGE_COUNT);
  await vi.waitFor(() => expect(figure(1).querySelector("canvas")).toBeNull());

  expect(figure(1).offsetHeight).toBe(drawnHeight);
});
