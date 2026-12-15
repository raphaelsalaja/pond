import { isHTMLTag } from "@pond/ui/dom";
import { PDFWorker, getDocument } from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PendingReveal } from "@/features/excerpts/viewers";
import { hiddenByFill } from "@/shared/test/hidden-by-fill";
import { letterPdf } from "@/shared/test/letter-pdf";
import { PdfPages } from ".";
import type { PdfRegion } from ".";
import {
  PDF_EXCERPT_HIGHLIGHT,
  PDF_FIND_HIGHLIGHT,
  pageRanges,
} from "../page-highlights";

const PAGE_COUNT = 40;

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
  kind: "pdf-region",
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
  /** The passage finder is a lazy import, which a busy CI runner can take over a second to load. */
  await vi.waitFor(
    () =>
      expect(
        pageRanges(PDF_EXCERPT_HIGHLIGHT, pdf.loadingTask.docId, 1).map(String),
      ).toEqual(["1"]),
    { timeout: 5000 },
  );
  await render(1, "", {
    reveal: { ...revealOnPage1, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
  });
  expect(pageRanges(PDF_EXCERPT_HIGHLIGHT, pdf.loadingTask.docId, 1)).toEqual(
    [],
  );
  const mark = figure(1).querySelector<HTMLElement>("[class*='mark']");
  expect(mark?.style.left).toBe("10%");
  expect(mark?.style.height).toBe("40%");
});

it("keeps the page readable under its marks in every theme", async () => {
  await render(1, "", {
    picking: true,
    onRegion: () => {},
    reveal: { ...revealOnPage1, rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
  });
  await vi.waitFor(() =>
    expect(figure(1).querySelector("span")?.textContent).toBe("1"),
  );
  const word = figure(1).querySelector("span");
  const mark = figure(1).querySelector("[class*='mark']");
  const picker = figure(1).querySelector('[role="application"]');
  if (!word || !mark || !picker) throw new Error("Page 1 is missing a mark");
  /** Capture needs a live pointer, which a dispatched event doesn't have. */
  Object.defineProperty(picker, "setPointerCapture", { value: () => {} });
  const box = picker.getBoundingClientRect();
  for (const [type, at] of [
    ["pointerdown", 0.25],
    ["pointermove", 0.5],
  ] as const) {
    await act(async () => {
      picker.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: box.left + box.width * at,
          clientY: box.top + box.height * at,
        }),
      );
    });
  }
  const dragged = picker.firstElementChild;
  if (!dragged) throw new Error("No region while dragging");
  const highlight = (name: string) =>
    getComputedStyle(word, `::highlight(${name})`).backgroundColor;
  expect(
    hiddenByFill({
      find: () => highlight(PDF_FIND_HIGHLIGHT),
      passage: () => highlight(PDF_EXCERPT_HIGHLIGHT),
      region: () => getComputedStyle(mark).backgroundColor,
      picking: () => getComputedStyle(dragged).backgroundColor,
    }),
  ).toEqual([]);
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
    expect(
      pageRanges(PDF_FIND_HIGHLIGHT, pdf.loadingTask.docId, 1).map(String),
    ).toEqual(["1"]),
  );
  await render(1, "");
  expect(pageRanges(PDF_FIND_HIGHLIGHT, pdf.loadingTask.docId, 1)).toEqual([]);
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
