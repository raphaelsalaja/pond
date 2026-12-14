import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useCallback, useEffect, useRef, useState } from "react";
import { makeExcerptFromFile } from "@/features/excerpts/lib/make-from-file";
import {
  onPendingReveal,
  takePendingReveal,
} from "@/features/excerpts/state/reveal";
import type { PendingReveal } from "@/features/excerpts/state/reveal";
import { FileBar } from "../file-bar";
import { pdfPageWidth, stepPdfZoom } from "../pdf-render-window";
import type { ViewerProps } from "../types";
import {
  cropCanvas,
  pageSelection,
  toPageRect,
  wordsInRect,
} from "./excerpt-geometry";
import { PdfPages } from "./page";
import type { PdfRegion } from "./page";
import { PdfThumbnail } from "./thumbnail";
import { PdfToolbar } from "./toolbar";
import type { PdfFitMode } from "./toolbar";
import { usePdfSearch } from "./use-pdf-search";
import styles from "./styles.module.css";

function isElement(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE;
}

export function PdfViewer(props: ViewerProps & { url: string }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const attachScroll = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    setScrollRoot(node);
  }, []);
  const [opened, setOpened] = useState<{
    url: string;
    document: PDFDocumentProxy;
  } | null>(null);
  const document = opened?.url === props.url ? opened.document : null;
  const [viewport, setViewport] = useState({ width: 800, height: 600 });
  const [pageAspectRatio, setPageAspectRatio] = useState(8.5 / 11);
  const [fitMode, setFitMode] = useState<PdfFitMode>("width");
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(false);
  const [thumbnailRoot, setThumbnailRoot] = useState<HTMLElement | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [reveal, setReveal] = useState<PendingReveal | null>(null);
  const error = failedUrl === props.url;

  useEffect(() => {
    let task: PDFDocumentLoadingTask | undefined;
    let active = true;
    const url = props.url;
    void import("pdfjs-dist")
      .then(async (pdf) => {
        if (!active) return;
        pdf.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        task = pdf.getDocument({ url });
        const next = await task.promise;
        if (active) {
          setOpened({ url, document: next });
          setCurrentPage(1);
          const firstPage = await next.getPage(1);
          if (active) {
            const firstViewport = firstPage.getViewport({ scale: 1 });
            setPageAspectRatio(firstViewport.width / firstViewport.height);
          }
        }
      })
      .catch(() => {
        if (active) {
          setFailedUrl(url);
        }
      });
    return () => {
      active = false;
      void task?.destroy();
    };
  }, [props.url]);

  useEffect(() => {
    const root = bodyRef.current;
    if (!root) return;
    const update = () =>
      setViewport({ width: root.clientWidth, height: root.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(
    () => () => {
      if (scrollFrameRef.current !== null) {
        cancelAnimationFrame(scrollFrameRef.current);
      }
    },
    [],
  );

  const width = pdfPageWidth({
    containerWidth: viewport.width,
    containerHeight: viewport.height,
    pageAspectRatio:
      rotation % 180 === 0 ? pageAspectRatio : 1 / pageAspectRatio,
    thumbnailsOpen,
    fitMode,
    zoom,
  });

  const goToPage = useCallback(
    (pageNumber: number) => {
      if (!document) return;
      const page = Math.min(document.numPages, Math.max(1, pageNumber));
      setCurrentPage(page);
      const target = scrollRef.current?.querySelector<HTMLElement>(
        `[data-pdf-page="${page}"]`,
      );
      const reduceMotion = globalThis.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      target?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      });
    },
    [document],
  );
  const search = usePdfSearch(document, goToPage);

  /** Shows an Excerpt kept from this PDF once its pages can be drawn. */
  useEffect(() => {
    if (!document) return;
    const take = () => {
      const next = takePendingReveal(props.save.id, props.file.path);
      if (!next) return;
      setReveal(next);
      if (next.page) goToPage(next.page);
    };
    take();
    return onPendingReveal(take);
  }, [document, goToPage, props.file.path, props.save.id]);

  useEffect(() => {
    if (!picking) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPicking(false);
    };
    globalThis.addEventListener("keydown", cancel);
    return () => globalThis.removeEventListener("keydown", cancel);
  }, [picking]);

  const keepSelection = useCallback((): boolean => {
    const selected = pageSelection(globalThis.getSelection(), (node) => {
      const element = isElement(node) ? node : node.parentElement;
      const page = element?.closest<HTMLElement>("[data-pdf-page]");
      const layer = element?.closest<HTMLElement>("[data-pdf-text]");
      if (!page || !layer || !scrollRef.current?.contains(page)) return null;
      return { layer, page: Number(page.dataset.pdfPage) };
    });
    if (!selected) return false;
    void makeExcerptFromFile({
      kind: "pdf-text",
      sourceId: props.save.id,
      asset: props.file.path,
      ...selected,
    }).then((kept) => {
      if (kept) globalThis.getSelection()?.removeAllRanges();
    });
    return true;
  }, [props.file.path, props.save.id]);

  const keepRegion = useCallback(
    async (region: PdfRegion) => {
      setPicking(false);
      const png = region.canvas
        ? await cropCanvas(region.canvas, region.rect)
        : null;
      if (!png) return;
      await makeExcerptFromFile({
        kind: "pdf-region",
        sourceId: props.save.id,
        asset: props.file.path,
        page: region.page,
        rect: toPageRect(region.rect, rotation),
        text: wordsInRect(region.sheet, region.rect),
        png,
      });
    },
    [props.file.path, props.save.id, rotation],
  );

  const syncCurrentPage = useCallback(() => {
    if (scrollFrameRef.current !== null) return;
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      const root = scrollRef.current;
      if (!root) return;
      const rootTop = root.getBoundingClientRect().top;
      let nearestPage = currentPage;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (const page of root.querySelectorAll<HTMLElement>(
        "[data-pdf-page]",
      )) {
        const pageNumber = Number(page.dataset.pdfPage);
        const distance = Math.abs(
          page.getBoundingClientRect().top - rootTop - 24,
        );
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestPage = pageNumber;
        }
      }
      if (Number.isFinite(nearestPage)) setCurrentPage(nearestPage);
    });
  }, [currentPage]);

  return (
    <div className={styles.pdf}>
      <div ref={bodyRef} className={styles.body}>
        {document && thumbnailsOpen ? (
          <nav
            ref={setThumbnailRoot}
            className={styles.thumbnails}
            aria-label="Page thumbnails"
          >
            {Array.from(
              { length: document.numPages },
              (_, pageIndex) => pageIndex + 1,
            ).map((pageNumber) => (
              <PdfThumbnail
                key={pageNumber}
                document={document}
                pageNumber={pageNumber}
                rotation={rotation}
                root={thumbnailRoot}
                active={pageNumber === currentPage}
                onSelect={goToPage}
              />
            ))}
          </nav>
        ) : null}
        <div
          ref={attachScroll}
          className={styles.scroll}
          data-scroll-fade="vertical"
          onScroll={syncCurrentPage}
          onPointerDown={() => setReveal(null)}
        >
          {!document && !error ? (
            <div className={styles.status}>Loading PDF</div>
          ) : null}
          {error ? (
            <div className={styles.status}>
              This PDF could not be rendered. You can still open or export it.
            </div>
          ) : null}
          {document ? (
            <PdfPages
              key={props.url}
              document={document}
              width={width}
              rotation={rotation}
              fallbackAspectRatio={pageAspectRatio}
              currentPage={currentPage}
              scrollRoot={scrollRoot}
              find={
                search.searchOpen && search.searchResults.length
                  ? search.searchQuery
                  : ""
              }
              picking={picking}
              onRegion={(region) => void keepRegion(region)}
              reveal={reveal}
            />
          ) : null}
        </div>
      </div>
      <FileBar {...props} label="PDF">
        <PdfToolbar
          document={document}
          url={props.url}
          currentPage={currentPage}
          goToPage={goToPage}
          thumbnailsOpen={thumbnailsOpen}
          onThumbnailsToggle={() => setThumbnailsOpen((value) => !value)}
          zoom={zoom}
          fitMode={fitMode}
          onZoomStep={(direction) => {
            setFitMode(null);
            setZoom((value) => stepPdfZoom(value, direction));
          }}
          onFit={(mode) => {
            setFitMode(mode);
            setZoom(1);
          }}
          onRotate={() => setRotation((value) => (value + 90) % 360)}
          search={search}
          picking={picking}
          onMakeExcerpt={() => {
            if (picking) setPicking(false);
            else if (!keepSelection()) setPicking(true);
          }}
        />
      </FileBar>
    </div>
  );
}
