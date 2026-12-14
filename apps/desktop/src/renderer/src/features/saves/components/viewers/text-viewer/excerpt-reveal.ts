import type { TextQuote } from "@shared/excerpt-contracts";
import {
  canonicalize,
  findExactQuote,
  findSimilarQuote,
} from "@shared/excerpt-text";

/** Name of the CSS highlight that shows an Excerpt's passage; styled with `::highlight()`. */
const EXCERPT_HIGHLIGHT = "pond-note-excerpt";

interface Piece {
  node: Text;
  start: number;
}

function isText(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE;
}

function locate(
  pieces: ReadonlyArray<Piece>,
  offset: number,
): [Text, number] | null {
  for (const piece of pieces) {
    if (offset <= piece.start + piece.node.length) {
      return [piece.node, Math.max(0, offset - piece.start)];
    }
  }
  return null;
}

/**
 * The passage on the page under `root`: its exact words, or failing that
 * the stretch most like them. Matching ignores spaces, case and curly
 * quotes, so the page's line breaks and the Markdown's agree.
 */
export function passageRange(
  root: HTMLElement,
  quote: TextQuote,
  hint: number | null,
): Range | null {
  const pieces: Array<Piece> = [];
  let text = "";
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!isText(node) || node.length === 0) continue;
    pieces.push({ node, start: text.length });
    text += `${node.data}\n`;
  }
  const canonical = canonicalize(text);
  const match =
    findExactQuote(canonical, quote, hint) ??
    findSimilarQuote(canonical, quote, hint);
  if (!match) return null;
  const from = locate(pieces, match.start);
  const to = locate(pieces, match.end);
  if (!from || !to) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(...from);
  range.setEnd(...to);
  return range;
}

/** Shows the passage and brings it into view, at once when motion is reduced. */
export function paintPassage(range: Range, reduceMotion: boolean): void {
  if ("highlights" in CSS) {
    CSS.highlights.set(EXCERPT_HIGHLIGHT, new Highlight(range));
  }
  const block = range.startContainer.parentElement;
  block?.scrollIntoView({
    block: "center",
    behavior: reduceMotion ? "auto" : "smooth",
  });
}

export function clearPassage(): void {
  if ("highlights" in CSS) CSS.highlights.delete(EXCERPT_HIGHLIGHT);
}
