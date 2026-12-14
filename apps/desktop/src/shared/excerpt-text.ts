import type { Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import type { TextQuote } from "./excerpt-contracts";

/**
 * How an Excerpt finds its passage again. The text it compares is what a
 * reader sees, derived from Markdown the same way in main and in the editor,
 * so neither side stores editor keys or DOM offsets.
 */

/** How much text either side of a quote is kept to tell repeats apart. */
const QUOTE_CONTEXT = 32;

/** The least similarity, 0 to 1, for a reworded passage to count as found. */
const APPROXIMATE_THRESHOLD = 0.6;

/** Past this many characters a source is only searched for exact matches. */
const APPROXIMATE_LIMIT = 600_000;

export interface ReaderHeading {
  /** Where the heading's text starts in the reader text. */
  start: number;
  text: string;
}

/** A block of words: where it sits in the reader text, and which lines of the Markdown hold it. */
export interface ReaderBlock {
  start: number;
  end: number;
  /** 1-based, inclusive, as Markdown parsers count them. */
  startLine: number;
  endLine: number;
}

export interface ReaderDocument {
  /** The words a reader sees. Blocks are separated by a newline. */
  text: string;
  headings: Array<ReaderHeading>;
  /** Paragraphs, headings, code and tables, in reading order. */
  blocks: Array<ReaderBlock>;
}

const LEAF_BLOCKS = new Set(["paragraph", "heading", "code", "table"]);

const ALERT_MARKER =
  /^(>[ \t]*)\[!(?:note|tip|important|warning|caution)\][ \t]*$/i;
const COLLAPSE_MARKER = /^:::(?:collapse(?: closed)?)?\s*$/;

/** Drops the markers of Pond's own Markdown, so only their words remain. */
function withoutPondMarkers(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) =>
      COLLAPSE_MARKER.test(line)
        ? ""
        : line.replace(ALERT_MARKER, "$1").replaceAll(/\+\+([^+]+)\+\+/g, "$1"),
    )
    .join("\n");
}

const BLOCKS = new Set([
  "paragraph",
  "heading",
  "code",
  "blockquote",
  "list",
  "listItem",
  "table",
  "tableRow",
  "thematicBreak",
  "html",
  "definition",
]);

/** The words a reader sees in this Markdown, and where each heading starts. */
export function readerDocument(markdown: string): ReaderDocument {
  let tree: Root;
  try {
    tree = fromMarkdown(withoutPondMarkers(markdown), {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()],
    });
  } catch {
    return { text: markdown, headings: [], blocks: [] };
  }
  let text = "";
  const headings: Array<ReaderHeading> = [];
  const blocks: Array<ReaderBlock> = [];
  const leaf = (node: Nodes, start: number) => {
    const position = node.position;
    if (!position || !LEAF_BLOCKS.has(node.type)) return;
    const end = text.replace(/\n+$/, "").length;
    if (end <= start) return;
    blocks.push({
      start,
      end,
      startLine: position.start.line,
      endLine: position.end.line,
    });
  };
  const block = () => {
    if (text.length > 0 && !text.endsWith("\n")) text += "\n";
  };
  const walk = (node: Nodes): void => {
    switch (node.type) {
      case "text":
        text += node.value;
        return;
      case "inlineCode":
        text += node.value;
        return;
      case "code": {
        block();
        const start = text.length;
        text += node.value;
        leaf(node, start);
        block();
        return;
      }
      case "break":
        text += "\n";
        return;
      case "image":
      case "imageReference":
      case "html":
      case "definition":
      case "footnoteDefinition":
      case "thematicBreak":
        return;
      case "tableCell":
        if (text.length > 0 && !/\s$/.test(text)) text += " ";
        for (const child of node.children) walk(child);
        return;
      case "heading": {
        block();
        const start = text.length;
        for (const child of node.children) walk(child);
        headings.push({ start, text: text.slice(start).trim() });
        leaf(node, start);
        block();
        return;
      }
      default:
        break;
    }
    if (BLOCKS.has(node.type)) block();
    const start = text.length;
    if ("children" in node) {
      for (const child of node.children) walk(child);
    }
    leaf(node, start);
    if (BLOCKS.has(node.type)) block();
  };
  walk(tree);
  return { text: text.replace(/\n+$/, ""), headings, blocks };
}

/**
 * The Markdown of the blocks that hold this stretch of reader text, whole
 * lines as written, so marks, lists and quotes come along. Null when no
 * block holds it.
 */
export function blocksMarkdown(
  markdown: string,
  document: ReaderDocument,
  start: number,
  end: number,
): string | null {
  const touched = document.blocks.filter(
    (block) => block.start < end && block.end > start,
  );
  const first = touched[0];
  if (!first) return null;
  const firstLine = Math.min(...touched.map((block) => block.startLine));
  const lastLine = Math.max(...touched.map((block) => block.endLine));
  const lines = markdown.split("\n").slice(firstLine - 1, lastLine);
  const text = lines.join("\n").trim();
  return text || null;
}

/** The words a reader sees in this Markdown. */
export function readerText(markdown: string): string {
  return readerDocument(markdown).text;
}

/** One space for every run of spaces and newlines, curly quotes made straight. */
export function normalizeText(text: string): string {
  return straighten(text.normalize("NFKC")).replaceAll(/\s+/g, " ").trim();
}

function straighten(text: string): string {
  return text
    .replaceAll(/[‘’‚‛′]/g, "'")
    .replaceAll(/[“”„‟″]/g, '"')
    .replaceAll(/[–—−]/g, "-")
    .replaceAll("…", ".".repeat(3))
    .replaceAll(" ", " ");
}

/**
 * Text as it's compared: no spaces at all, case folded, quotes and dashes
 * made plain. `map[i]` is the index in the original of canonical character i,
 * and `map[text.length]` is the original's length, so a match maps back.
 * `ends[i]` is where that original character ends, so a match that ends on
 * an emoji keeps both halves of it.
 */
export interface CanonicalText {
  text: string;
  map: Array<number>;
  ends: Array<number>;
}

export function canonicalize(source: string): CanonicalText {
  let text = "";
  const map: Array<number> = [];
  const ends: Array<number> = [];
  let index = 0;
  for (const char of source) {
    if (!/\s/.test(char)) {
      const folded = straighten(char.normalize("NFKC")).toLowerCase();
      for (const piece of folded) {
        if (/\s/.test(piece)) continue;
        text += piece;
        for (let unit = 0; unit < piece.length; unit++) {
          map.push(index);
          ends.push(index + char.length);
        }
      }
    }
    index += char.length;
  }
  map.push(source.length);
  return { text, map, ends };
}

export interface QuoteMatch {
  /** Offsets in the text searched. */
  start: number;
  end: number;
  /** 1 for the exact passage, less for a reworded one. */
  score: number;
}

/** How many characters agree, reading backwards from the end of both. */
function agreeBackwards(a: string, b: string): number {
  let count = 0;
  while (
    count < a.length &&
    count < b.length &&
    a[a.length - 1 - count] === b[b.length - 1 - count]
  ) {
    count += 1;
  }
  return count;
}

function agreeForwards(a: string, b: string): number {
  let count = 0;
  while (count < a.length && count < b.length && a[count] === b[count]) {
    count += 1;
  }
  return count;
}

function backTo(canonical: CanonicalText, start: number, end: number) {
  const from = canonical.map[start] ?? 0;
  /** The end maps to where the last character matched ends, before any space. */
  const to = canonical.ends[end - 1] ?? canonical.map[end] ?? from;
  return { start: from, end: Math.max(from, to) };
}

/**
 * Finds the quote exactly. Several matches are told apart by the text either
 * side, then by how close each is to `hint`, a 0–1 position in the text.
 */
export function findExactQuote(
  canonical: CanonicalText,
  quote: TextQuote,
  hint: number | null = null,
): QuoteMatch | null {
  const exact = canonicalize(quote.exact).text;
  if (!exact) return null;
  const prefix = canonicalize(quote.prefix).text;
  const suffix = canonicalize(quote.suffix).text;
  const haystack = canonical.text;
  let best: { at: number; score: number } | null = null;
  for (
    let at = haystack.indexOf(exact);
    at !== -1;
    at = haystack.indexOf(exact, at + 1)
  ) {
    const before = haystack.slice(Math.max(0, at - prefix.length), at);
    const after = haystack.slice(
      at + exact.length,
      at + exact.length + suffix.length,
    );
    const context =
      agreeBackwards(before, prefix) + agreeForwards(after, suffix);
    const distance =
      hint === null || haystack.length === 0
        ? 0
        : Math.abs(at / haystack.length - hint);
    /** Context outweighs position: one agreeing character beats any distance. */
    const score = context - distance;
    if (!best || score > best.score) best = { at, score };
  }
  if (!best) return null;
  return { ...backTo(canonical, best.at, best.at + exact.length), score: 1 };
}

function trigrams(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (let index = 0; index + 3 <= text.length; index++) {
    const gram = text.slice(index, index + 3);
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  return counts;
}

function dice(a: Map<string, number>, b: Map<string, number>): number {
  let shared = 0;
  let total = 0;
  for (const count of a.values()) total += count;
  for (const [gram, count] of b) {
    total += count;
    shared += Math.min(count, a.get(gram) ?? 0);
  }
  return total === 0 ? 0 : (2 * shared) / total;
}

/**
 * Finds a passage that was reworded since: the stretch of text most like the
 * quote, by shared three-letter runs. Bounded, so a long source can't stall
 * the caller, and below `APPROXIMATE_THRESHOLD` nothing counts as found.
 */
export function findSimilarQuote(
  canonical: CanonicalText,
  quote: TextQuote,
  hint: number | null = null,
): QuoteMatch | null {
  const exact = canonicalize(quote.exact).text;
  const haystack = canonical.text;
  if (exact.length < 12 || haystack.length > APPROXIMATE_LIMIT) return null;
  const wanted = trigrams(exact);
  const length = exact.length;
  const stride = Math.max(1, Math.floor(length / 10));
  const near = (at: number) =>
    hint === null || haystack.length === 0
      ? 0
      : Math.abs(at / haystack.length - hint) * 0.05;
  let best = { at: 0, length, score: -1 };
  const lastStart = Math.max(0, haystack.length - Math.floor(length * 0.75));
  for (let at = 0; at <= lastStart; at += stride) {
    const score =
      dice(trigrams(haystack.slice(at, at + length)), wanted) - near(at);
    if (score > best.score) best = { at, length, score };
  }
  if (best.score < 0) return null;
  /** Refine around the best window: shift its start and try a shorter or longer passage. */
  const step = Math.max(1, Math.floor(stride / 4));
  const coarse = best;
  for (
    let at = Math.max(0, coarse.at - stride);
    at <= coarse.at + stride;
    at += step
  ) {
    for (let scale = 0.75; scale <= 1.251; scale += 0.05) {
      const size = Math.max(3, Math.round(length * scale));
      if (at + size > haystack.length + 1) continue;
      const score =
        dice(trigrams(haystack.slice(at, at + size)), wanted) - near(at);
      if (score > best.score) best = { at, length: size, score };
    }
  }
  const similarity = best.score + near(best.at);
  if (similarity < APPROXIMATE_THRESHOLD) return null;
  const end = Math.min(haystack.length, best.at + best.length);
  return { ...backTo(canonical, best.at, end), score: similarity };
}

/** The quote and its context for a stretch of the reader text. */
export function quoteAt(text: string, start: number, end: number): TextQuote {
  const before = normalizeText(text.slice(Math.max(0, start - 200), start));
  const after = normalizeText(text.slice(end, end + 200));
  return {
    exact: normalizeText(text.slice(start, end)),
    prefix: before.slice(-QUOTE_CONTEXT),
    suffix: after.slice(0, QUOTE_CONTEXT),
  };
}

/** The heading a reader would see above this point, if any. */
export function headingBefore(
  headings: ReadonlyArray<ReaderHeading>,
  at: number,
): string | null {
  let found: string | null = null;
  for (const heading of headings) {
    if (heading.start > at) break;
    found = heading.text || found;
  }
  return found;
}
