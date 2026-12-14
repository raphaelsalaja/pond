import type { ExcerptRect, TextQuote } from "@shared/excerpt-contracts";

/** Characters of the page's text kept either side of a quote, to tell repeats apart. */
const CONTEXT = 32;

/** A text selection on one PDF page, as an Excerpt keeps it. */
export interface PageSelection {
  page: number;
  quote: TextQuote;
  position: { start: number; end: number };
}

/** How many characters of `layer`'s text come before `node` at `offset`. */
function offsetIn(layer: HTMLElement, node: Node, offset: number): number {
  const range = layer.ownerDocument.createRange();
  range.setStart(layer, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

/**
 * The selected words, when they lie on one page's text layer. `layerOf`
 * finds the text layer around a node and its page number.
 */
export function pageSelection(
  selection: Selection | null,
  layerOf: (node: Node) => { layer: HTMLElement; page: number } | null,
): PageSelection | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  const from = layerOf(range.startContainer);
  const to = layerOf(range.endContainer);
  if (!from || !to || from.layer !== to.layer) return null;
  const exact = range.toString();
  if (!exact.trim()) return null;
  const text = from.layer.textContent ?? "";
  const start = offsetIn(from.layer, range.startContainer, range.startOffset);
  const end = Math.max(
    start,
    offsetIn(from.layer, range.endContainer, range.endOffset),
  );
  return {
    page: from.page,
    quote: {
      exact,
      prefix: text.slice(Math.max(0, start - CONTEXT), start),
      suffix: text.slice(end, end + CONTEXT),
    },
    position: { start, end },
  };
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** The rectangle between two points, 0 to 1, whichever way it was dragged. */
export function rectBetween(a: PagePoint, b: PagePoint): ExcerptRect {
  const x = clamp(Math.min(a.x, b.x));
  const y = clamp(Math.min(a.y, b.y));
  return {
    x,
    y,
    w: clamp(Math.max(a.x, b.x)) - x,
    h: clamp(Math.max(a.y, b.y)) - y,
  };
}

/** A point on a page, 0 to 1 from its top left. */
export interface PagePoint {
  x: number;
  y: number;
}

/** A point on the page as shown, turned back to the page as stored. */
function unrotate(point: PagePoint, rotation: number): PagePoint {
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: point.y, y: 1 - point.x };
    case 180:
      return { x: 1 - point.x, y: 1 - point.y };
    case 270:
      return { x: 1 - point.y, y: point.x };
    default:
      return point;
  }
}

function rotate(point: PagePoint, rotation: number): PagePoint {
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: 1 - point.y, y: point.x };
    case 180:
      return { x: 1 - point.x, y: 1 - point.y };
    case 270:
      return { x: point.y, y: 1 - point.x };
    default:
      return point;
  }
}

/** A rectangle drawn on the page as shown, as it sits on the unrotated page. */
export function toPageRect(rect: ExcerptRect, rotation: number): ExcerptRect {
  return rectBetween(
    unrotate({ x: rect.x, y: rect.y }, rotation),
    unrotate({ x: rect.x + rect.w, y: rect.y + rect.h }, rotation),
  );
}

/** A rectangle on the unrotated page, as it shows on the rotated one. */
export function toShownRect(rect: ExcerptRect, rotation: number): ExcerptRect {
  return rectBetween(
    rotate({ x: rect.x, y: rect.y }, rotation),
    rotate({ x: rect.x + rect.w, y: rect.y + rect.h }, rotation),
  );
}

/** The words whose middle lies inside `rect` of `sheet`, in reading order. */
export function wordsInRect(sheet: HTMLElement, rect: ExcerptRect): string {
  const box = sheet.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return "";
  const words: Array<string> = [];
  for (const span of sheet.querySelectorAll("span")) {
    if (span.children.length > 0) continue;
    const at = span.getBoundingClientRect();
    const x = (at.left + at.width / 2 - box.left) / box.width;
    const y = (at.top + at.height / 2 - box.top) / box.height;
    const inside =
      x >= rect.x &&
      x <= rect.x + rect.w &&
      y >= rect.y &&
      y <= rect.y + rect.h;
    const text = span.textContent?.trim();
    if (inside && text) words.push(text);
  }
  return words.join(" ");
}

/** The part of the drawn page inside `rect`, as a PNG. */
export async function cropCanvas(
  canvas: HTMLCanvasElement,
  rect: ExcerptRect,
): Promise<Uint8Array | null> {
  const left = Math.floor(rect.x * canvas.width);
  const top = Math.floor(rect.y * canvas.height);
  const width = Math.max(1, Math.round(rect.w * canvas.width));
  const height = Math.max(1, Math.round(rect.h * canvas.height));
  const out = canvas.ownerDocument.createElement("canvas");
  out.width = width;
  out.height = height;
  const context = out.getContext("2d");
  if (!context) return null;
  context.drawImage(canvas, left, top, width, height, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => {
    out.toBlob(resolve, "image/png");
  });
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}
