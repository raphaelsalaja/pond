import type {
  ExcerptComment,
  TextQuote,
} from "../../../shared/excerpt-contracts";
import {
  canonicalize,
  findExactQuote,
  readerText,
} from "../../../shared/excerpt-text";

/**
 * Comments whose phrase is no longer in `body` keep their words but lose the
 * pin, so an Update From Source never deletes what the person wrote.
 */
export function repinComments(
  comments: ReadonlyArray<ExcerptComment>,
  body: string,
): Array<ExcerptComment> {
  if (comments.every((comment) => !comment.quote)) return [...comments];
  const canonical = canonicalize(readerText(body));
  return comments.map((comment) =>
    comment.quote && !findExactQuote(canonical, comment.quote)
      ? { ...comment, quote: null }
      : comment,
  );
}

/** Whether `quote` is a phrase in `body`, so a comment can pin to it. */
export function quoteInBody(quote: TextQuote, body: string): boolean {
  return Boolean(findExactQuote(canonicalize(readerText(body)), quote));
}
