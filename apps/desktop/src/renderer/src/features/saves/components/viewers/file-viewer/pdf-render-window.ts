/**
 * Pages to keep drawn: the pages near the viewport plus the current page and
 * its neighbors. Everything else is released, so memory stays flat however
 * far you scroll.
 */
export function pdfRenderWindow(
  nearPages: ReadonlySet<number>,
  currentPage: number,
  pageCount: number,
  overscan = 1,
): Set<number> {
  const pages = new Set<number>();
  for (const page of nearPages) {
    if (page >= 1 && page <= pageCount) pages.add(page);
  }
  const start = Math.max(1, currentPage - overscan);
  const end = Math.min(pageCount, currentPage + overscan);
  for (let page = start; page <= end; page += 1) pages.add(page);
  return pages;
}

/** Records a page entering or leaving the band around the viewport. */
export function setPdfPageNear(
  current: ReadonlySet<number>,
  pageNumber: number,
  near: boolean,
): ReadonlySet<number> {
  if (current.has(pageNumber) === near) return current;
  const next = new Set(current);
  if (near) next.add(pageNumber);
  else next.delete(pageNumber);
  return next;
}

const PDF_ZOOM_MIN = 0.5;
const PDF_ZOOM_MAX = 2.5;
const PDF_ZOOM_STEP = 0.1;

export function clampPdfZoom(value: number): number {
  return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, value));
}

export function stepPdfZoom(value: number, direction: -1 | 1): number {
  return clampPdfZoom(
    Math.round((value + direction * PDF_ZOOM_STEP) * 10) / 10,
  );
}

export function pdfPageWidth({
  containerWidth,
  containerHeight,
  pageAspectRatio,
  thumbnailsOpen,
  fitMode,
  zoom,
}: {
  containerWidth: number;
  containerHeight: number;
  pageAspectRatio: number;
  thumbnailsOpen: boolean;
  fitMode: "width" | "page" | null;
  zoom: number;
}): number {
  const sidebarWidth = thumbnailsOpen ? 132 : 0;
  const fitWidth = Math.max(160, containerWidth - sidebarWidth - 48);
  if (fitMode === "page") {
    const heightBound = Math.max(160, containerHeight - 48) * pageAspectRatio;
    return Math.round(Math.min(fitWidth, heightBound));
  }
  if (fitMode === "width") return Math.round(fitWidth);
  return Math.round(fitWidth * clampPdfZoom(zoom));
}
