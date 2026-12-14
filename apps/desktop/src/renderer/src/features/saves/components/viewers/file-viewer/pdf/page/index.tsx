import type { ExcerptRect } from "@shared/excerpt-contracts";
import log from "electron-log/renderer";
import { TextLayer } from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";
import type { PendingReveal } from "@/features/excerpts/viewers";
import { findRanges } from "../../../text-viewer/find";
import { pdfRenderWindow, setPdfPageNear } from "../../pdf-render-window";
import { rectBetween, toShownRect } from "../excerpt-geometry";
import type { PagePoint } from "../excerpt-geometry";
import {
  PDF_EXCERPT_HIGHLIGHT,
  PDF_FIND_HIGHLIGHT,
  paintPageRanges,
} from "../page-highlights";
import styles from "./styles.module.css";

/** Scrolling away or resizing cancels a render, which rejects its promise on purpose. */
function reportRenderFailure(cause: unknown): void {
  if (cause instanceof Error && cause.name === "RenderingCancelledException") {
    return;
  }
  log.warn("[pond pdf] page render failed", cause);
}

/** Where a pointer is on the sheet, 0 to 1 from its top left. */
function pointAt(event: PointerEvent<HTMLElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  return {
    x: (event.clientX - box.left) / Math.max(1, box.width),
    y: (event.clientY - box.top) / Math.max(1, box.height),
  };
}

function rectStyle(rect: ExcerptRect): CSSProperties {
  return {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.w * 100}%`,
    height: `${rect.h * 100}%`,
  };
}

/** Gives the canvas's backing store back to the GPU process right away. */
function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** A region dragged on a page, with what it was dragged over. */
export interface PdfRegion {
  page: number;
  /** As shown, 0 to 1 from the sheet's top left. */
  rect: ExcerptRect;
  sheet: HTMLElement;
  canvas: HTMLCanvasElement | null;
}

/**
 * Every page of a document, drawn only near the viewport. Pages that scroll
 * away release their canvases and draw again when they come back.
 */
export function PdfPages({
  document,
  width,
  rotation,
  fallbackAspectRatio,
  currentPage,
  scrollRoot,
  find = "",
  picking = false,
  onRegion,
  reveal = null,
}: {
  document: PDFDocumentProxy;
  width: number;
  rotation: number;
  fallbackAspectRatio: number;
  currentPage: number;
  scrollRoot: HTMLDivElement | null;
  /** What Find looks for; its matches are painted on every drawn page. */
  find?: string;
  /** Whether dragging on a page picks a region to keep. */
  picking?: boolean;
  onRegion?: (region: PdfRegion) => void;
  /** An Excerpt to show, on its page. */
  reveal?: PendingReveal | null;
}) {
  const [nearPages, setNearPages] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const setPageNear = useCallback((pageNumber: number, near: boolean) => {
    setNearPages((current) => setPdfPageNear(current, pageNumber, near));
  }, []);
  const pagesToRender = useMemo(
    () => pdfRenderWindow(nearPages, currentPage, document.numPages),
    [currentPage, document.numPages, nearPages],
  );
  return Array.from(
    { length: document.numPages },
    (_, pageIndex) => pageIndex + 1,
  ).map((pageNumber) => (
    <PdfPage
      key={pageNumber}
      document={document}
      pageNumber={pageNumber}
      width={width}
      rotation={rotation}
      fallbackAspectRatio={fallbackAspectRatio}
      render={pagesToRender.has(pageNumber)}
      scrollRoot={scrollRoot}
      onNearChange={setPageNear}
      find={find}
      picking={picking}
      onRegion={onRegion}
      reveal={reveal?.page === pageNumber ? reveal : null}
    />
  ));
}

function PdfPage({
  document,
  pageNumber,
  width,
  rotation,
  fallbackAspectRatio,
  render,
  scrollRoot,
  onNearChange,
  find,
  picking,
  onRegion,
  reveal,
}: {
  document: PDFDocumentProxy;
  pageNumber: number;
  width: number;
  rotation: number;
  /** Width over height of an unrotated page, used until this page loads. */
  fallbackAspectRatio: number;
  render: boolean;
  scrollRoot: HTMLDivElement | null;
  onNearChange: (pageNumber: number, near: boolean) => void;
  find: string;
  picking: boolean;
  onRegion: ((region: PdfRegion) => void) | undefined;
  reveal: PendingReveal | null;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragFrom = useRef<PagePoint | null>(null);
  const [drag, setDrag] = useState<{
    from: { x: number; y: number };
    to: { x: number; y: number };
  } | null>(null);
  const figureRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  /** Bumps each time the page's text is laid out, so highlights paint again. */
  const [textVersion, setTextVersion] = useState(0);
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);

  useEffect(() => {
    const figure = figureRef.current;
    if (!figure || !scrollRoot) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (entry) onNearChange(pageNumber, entry.isIntersecting);
      },
      { root: scrollRoot, rootMargin: "100% 0px" },
    );
    observer.observe(figure);
    return () => {
      observer.disconnect();
      onNearChange(pageNumber, false);
    };
  }, [onNearChange, pageNumber, scrollRoot]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!render || !canvas) return;
    return () => releaseCanvas(canvas);
  }, [render]);

  useEffect(() => {
    if (!render) return;
    let active = true;
    let renderTask: ReturnType<
      Awaited<ReturnType<typeof document.getPage>>["render"]
    > | null = null;
    let textLayer: TextLayer | null = null;
    void document
      .getPage(pageNumber)
      .then((page) => {
        if (!active || !canvasRef.current) return;
        const unrotated = page.getViewport({ scale: 1, rotation: 0 });
        setAspectRatio(unrotated.width / unrotated.height);
        const base = page.getViewport({ scale: 1, rotation });
        const cssScale = Math.min(2, width / base.width);
        const pixelRatio = Math.min(globalThis.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({
          scale: cssScale * pixelRatio,
          rotation,
        });
        const canvas = canvasRef.current;
        const context = canvas.getContext("2d");
        if (!context) return;
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        renderTask = page.render({ canvas, canvasContext: context, viewport });
        void renderTask.promise.catch(reportRenderFailure);
        const layer = textRef.current;
        if (!layer) return;
        /** The text sits at the size the page shows, not the canvas's pixels. */
        const shown = width / base.width;
        layer.replaceChildren();
        layer.style.setProperty("--total-scale-factor", String(shown));
        textLayer = new TextLayer({
          textContentSource: page.streamTextContent(),
          container: layer,
          viewport: page.getViewport({ scale: shown, rotation }),
        });
        void textLayer
          .render()
          .then(() => {
            if (active) setTextVersion((version) => version + 1);
          })
          .catch(reportRenderFailure);
      })
      .catch((cause: unknown) => {
        /** Closing the document while a page loads rejects on purpose. */
        if (active) reportRenderFailure(cause);
      });
    return () => {
      active = false;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [document, pageNumber, render, rotation, width]);

  const documentId = document.loadingTask.docId;

  useEffect(() => {
    const layer = textRef.current;
    const ranges =
      render && layer && find.trim() ? findRanges(layer, find) : [];
    paintPageRanges(PDF_FIND_HIGHLIGHT, documentId, pageNumber, ranges);
    return () =>
      paintPageRanges(PDF_FIND_HIGHLIGHT, documentId, pageNumber, []);
  }, [documentId, find, pageNumber, render, textVersion]);

  useEffect(() => {
    const layer = textRef.current;
    const quote = reveal?.quote;
    if (!render || !layer || !quote) return;
    let active = true;
    /** The passage finder loads only when there's a passage to find. */
    void import("../../../text-viewer/excerpt-reveal").then((passage) => {
      if (!active) return;
      const range = passage.passageRange(layer, quote, reveal.hint);
      if (range) {
        paintPageRanges(PDF_EXCERPT_HIGHLIGHT, documentId, pageNumber, [range]);
      }
    });
    return () => {
      active = false;
      paintPageRanges(PDF_EXCERPT_HIGHLIGHT, documentId, pageNumber, []);
    };
  }, [documentId, pageNumber, render, reveal, textVersion]);

  const dragged = drag ? rectBetween(drag.from, drag.to) : null;
  const marked = reveal?.rect ? toShownRect(reveal.rect, rotation) : null;

  const ratio = aspectRatio ?? fallbackAspectRatio;

  return (
    <figure
      ref={figureRef}
      className={styles.page}
      aria-label={`Page ${pageNumber}`}
      data-pdf-page={pageNumber}
      style={{ width }}
    >
      <div
        ref={sheetRef}
        className={styles.sheet}
        style={{ aspectRatio: rotation % 180 === 0 ? ratio : 1 / ratio }}
      >
        {render ? (
          <>
            <canvas ref={canvasRef} />
            <div
              ref={textRef}
              className={styles["text-layer"]}
              data-pdf-text=""
            />
          </>
        ) : null}
        {marked ? (
          <div className={styles.mark} style={rectStyle(marked)} />
        ) : null}
        {picking && onRegion ? (
          <div
            role="application"
            aria-label={`Drag over the part of page ${pageNumber} to keep`}
            className={styles.picker}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const at = pointAt(event);
              dragFrom.current = at;
              setDrag({ from: at, to: at });
            }}
            onPointerMove={(event) => {
              const from = dragFrom.current;
              if (from) setDrag({ from, to: pointAt(event) });
            }}
            onPointerUp={(event) => {
              const from = dragFrom.current;
              const sheet = sheetRef.current;
              dragFrom.current = null;
              setDrag(null);
              if (!from || !sheet) return;
              const rect = rectBetween(from, pointAt(event));
              if (rect.w < 0.01 || rect.h < 0.01) return;
              onRegion({
                page: pageNumber,
                rect,
                sheet,
                canvas: canvasRef.current,
              });
            }}
            onPointerCancel={() => {
              dragFrom.current = null;
              setDrag(null);
            }}
          >
            {dragged ? (
              <div className={styles.dragged} style={rectStyle(dragged)} />
            ) : null}
          </div>
        ) : null}
      </div>
      <figcaption>{pageNumber}</figcaption>
    </figure>
  );
}
