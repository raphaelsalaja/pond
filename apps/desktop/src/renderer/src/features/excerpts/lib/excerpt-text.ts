import { normalizeText, readerText } from "@shared/excerpt-text";

/** An Excerpt's words on one line, for a list row or an accessible name. */
export function excerptPreviewText(body: string, limit = 140): string {
  const text = normalizeText(readerText(body));
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}
