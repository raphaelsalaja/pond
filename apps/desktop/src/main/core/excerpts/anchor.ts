import type {
  Excerpt,
  ExcerptMatch,
  ExcerptState,
  TextQuote,
} from "../../../shared/excerpt-contracts";
import {
  canonicalize,
  findExactQuote,
  findSimilarQuote,
  headingBefore,
  normalizeText,
  quoteAt,
  readerDocument,
} from "../../../shared/excerpt-text";

/** What Pond knows about an Excerpt's source right now. */
export interface ExcerptSource {
  /** False once the Save is purged or was never in this Library. */
  exists: boolean;
  trashed: boolean;
  /** A locked Note is never read, so its words can't leak into an Excerpt's state. */
  locked: boolean;
  /** The asset's text, for kinds that quote text. Null when it can't be read. */
  text: string | null;
  /** The asset's sha256 now, to tell an untouched source at a glance. */
  sha256: string | null;
}

export interface ExcerptAnchor {
  state: ExcerptState;
  match: ExcerptMatch | null;
}

const NOT_FOUND: ExcerptAnchor = { state: "lost", match: null };

/** The passage at these offsets of `text`, and how far down `text` it starts. */
function matchIn(text: string, start: number, end: number): ExcerptMatch {
  return {
    start,
    end,
    text: text.slice(start, end),
    hint: text.length > 0 ? Math.min(1, start / text.length) : 0,
  };
}

const BOUNDARY = /[.!?\n]/;

/**
 * Widens a reworded match to the sentence or block it sits in, when that's
 * close by. Similarity alone favours a shorter stretch, which would cut a
 * rewritten ending off.
 */
function toBoundaries(text: string, start: number, end: number) {
  const reach = Math.max(8, Math.round((end - start) * 0.25));
  let from = start;
  while (
    from > 0 &&
    start - from < reach &&
    !BOUNDARY.test(text[from - 1] ?? "")
  ) {
    from -= 1;
  }
  if (from > 0 && !BOUNDARY.test(text[from - 1] ?? "")) from = start;
  let to = end;
  while (
    to < text.length &&
    to - end < reach &&
    !BOUNDARY.test(text[to - 1] ?? "")
  ) {
    to += 1;
  }
  if (to < text.length && !BOUNDARY.test(text[to - 1] ?? "")) to = end;
  while (from < to && /\s/.test(text[from] ?? "")) from += 1;
  return { start: from, end: to };
}

/**
 * Where a quote sits in a text, and how it stands: `intact` when the exact
 * words are there, `changed` when a reworded passage is close enough, `lost`
 * otherwise. Nothing here writes: the result is only shown.
 */
export function anchorQuote(
  text: string,
  quote: TextQuote,
  position: { start: number; end: number } | null,
): ExcerptAnchor {
  const canonical = canonicalize(text);
  const hint =
    position && text.length > 0
      ? Math.min(1, position.start / text.length)
      : null;
  const exact = findExactQuote(canonical, quote, hint);
  if (exact) {
    return {
      state: "intact",
      match: matchIn(text, exact.start, exact.end),
    };
  }
  const similar = findSimilarQuote(canonical, quote, hint);
  if (similar) {
    const range = toBoundaries(text, similar.start, similar.end);
    return {
      state: "changed",
      match: matchIn(text, range.start, range.end),
    };
  }
  return NOT_FOUND;
}

/** How an Excerpt's passage stands in its source. Trash, deletion and locks come before the words. */
export function anchorExcerpt(
  excerpt: Excerpt,
  source: ExcerptSource,
): ExcerptAnchor {
  if (!source.exists) return { state: "deleted", match: null };
  if (source.trashed) return { state: "trashed", match: null };
  if (source.locked) return { state: "locked", match: null };
  switch (excerpt.kind) {
    case "text": {
      if (source.text === null) return NOT_FOUND;
      const text = readerDocument(source.text).text;
      const { quote, position } = excerpt.selector;
      if (
        excerpt.sourceSha256 !== null &&
        source.sha256 === excerpt.sourceSha256 &&
        position.end <= text.length
      ) {
        return {
          state: "intact",
          match: matchIn(text, position.start, position.end),
        };
      }
      return anchorQuote(text, quote, position);
    }
    case "pdf-text": {
      if (
        excerpt.sourceSha256 !== null &&
        source.sha256 === excerpt.sourceSha256
      ) {
        const { position } = excerpt.selector;
        return {
          state: "intact",
          match: {
            ...position,
            text: excerpt.selector.quote.exact,
            hint: 0,
          },
        };
      }
      if (source.text === null) return NOT_FOUND;
      return anchorQuote(
        source.text,
        excerpt.selector.quote,
        excerpt.selector.position,
      );
    }
    case "pdf-region":
    case "image-region":
    case "time-span":
      /** A region or span can't be searched for, so any change to the file counts as changed. */
      if (source.sha256 === null) return NOT_FOUND;
      return {
        state:
          excerpt.sourceSha256 === null ||
          source.sha256 === excerpt.sourceSha256
            ? "intact"
            : "changed",
        match: null,
      };
  }
}

export interface TextCapture {
  quote: TextQuote;
  position: { start: number; end: number };
  heading: string | null;
}

/**
 * The selector for a snapshot taken from this source: where its words sit in
 * the source's reader text, with the text either side and the heading above.
 * `hint` is how far down the source the selection was, 0 to 1. Null when the
 * snapshot's words aren't in the source, which means the flush didn't land.
 */
export function captureText(
  sourceMarkdown: string,
  snapshotMarkdown: string,
  hint: number | null,
): TextCapture | null {
  const document = readerDocument(sourceMarkdown);
  const words = normalizeText(readerDocument(snapshotMarkdown).text);
  if (!words) return null;
  const found = findExactQuote(
    canonicalize(document.text),
    { exact: words, prefix: "", suffix: "" },
    hint,
  );
  if (!found) return null;
  return {
    quote: quoteAt(document.text, found.start, found.end),
    position: { start: found.start, end: found.end },
    heading: headingBefore(document.headings, found.start),
  };
}
