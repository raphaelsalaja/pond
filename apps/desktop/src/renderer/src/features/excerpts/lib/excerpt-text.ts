import type { Excerpt } from "@shared/excerpt-contracts";
import { normalizeText, readerText } from "@shared/excerpt-text";

/** An Excerpt's words on one line, for a list row or an accessible name. */
export function excerptPreviewText(body: string, limit = 140): string {
  const text = normalizeText(readerText(body));
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

/** `m:ss`, or `h:mm:ss` past an hour. */
export function excerptTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

/** Where in its source an Excerpt was kept: a heading, a page or a span of time. */
export function excerptPlace(excerpt: Excerpt): string | null {
  switch (excerpt.kind) {
    case "text":
      return excerpt.selector.heading;
    case "pdf-text":
    case "pdf-region":
      return `Page ${excerpt.selector.page}`;
    case "image-region":
      return excerpt.selector.frameIndex > 0
        ? `Region of Frame ${excerpt.selector.frameIndex + 1}`
        : "Region";
    case "time-span":
      return `${excerptTime(excerpt.selector.start)}–${excerptTime(excerpt.selector.end)}`;
    default:
      return null;
  }
}
