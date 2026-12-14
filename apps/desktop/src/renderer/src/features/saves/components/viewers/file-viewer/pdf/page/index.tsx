import log from "electron-log/renderer";
import { TextLayer } from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { findRanges } from "../../../text-viewer/find";
import { pdfRenderWindow, setPdfPageNear } from "../../pdf-render-window";
import { PDF_FIND_HIGHLIGHT, paintPageRanges } from "../page-highlights";
import styles from "./styles.module.css";

/** Scrolling away or resizing cancels a render, which rejects its promise on purpose. */
function reportRenderFailure(cause: unknown): void {
  if (cause instanceof Error && cause.name === "RenderingCancelledException") {
    return;
  }
  log.warn("[pond pdf] page render failed", cause);
}

/** Gives the canvas's backing store back to the GPU process right away. */
function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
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
}: {
  document: PDFDocumentProxy;
  width: number;
  rotation: number;
  fallbackAspectRatio: number;
  currentPage: number;
  scrollRoot: HTMLDivElement | null;
  /** What Find looks for; its matches are painted on every drawn page. */
  find?: string;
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
}) {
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

  useEffect(() => {
    const layer = textRef.current;
    const ranges =
      render && layer && find.trim() ? findRanges(layer, find) : [];
    paintPageRanges(PDF_FIND_HIGHLIGHT, pageNumber, ranges);
    return () => paintPageRanges(PDF_FIND_HIGHLIGHT, pageNumber, []);
  }, [find, pageNumber, render, textVersion]);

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
        className={styles.sheet}
        style={{ aspectRatio: rotation % 180 === 0 ? ratio : 1 / ratio }}
      >
        {render ? (
          <>
            <canvas ref={canvasRef} />
            <div ref={textRef} className={styles["text-layer"]} />
          </>
        ) : null}
      </div>
      <figcaption>{pageNumber}</figcaption>
    </figure>
  );
}
