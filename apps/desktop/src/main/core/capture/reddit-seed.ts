import type { JsonValue } from "@pond/schema/json";
import { majorityMediaType } from "@pond/schema/media-type";
import type { RawJson } from "@pond/schema/raw";
import type { EnqueueSeed } from "../pipeline/seed";
import {
  captureFromEntry,
  entryFromPost,
} from "../refresh/harvest/reddit/listing";

/**
 * Reads Reddit's own API object for a post, the `t3` thing its JSON API
 * returns, with the parser the post harvest uses. A thing for another post, or
 * one without an author or anything to show, reads as nothing.
 */
export function redditSeedFromPost(
  post: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  const entry = entryFromPost(post);
  if (entry?.sourceId !== sourceId || !entry.author) return null;
  if (entry.author === "[deleted]") return null;
  if (!entry.title && !entry.description && !entry.mediaUrls?.length) {
    return null;
  }
  const capture = captureFromEntry(entry, sourceId);
  const rawJson: RawJson = {
    capture,
    extractorId: "reddit-seed",
    extractedAt: new Date().toISOString(),
  };
  const publishedAt = entry.publishedAt ? new Date(entry.publishedAt) : null;
  return {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: entry.author,
    mediaUrl: entry.mediaUrl ?? null,
    mediaType: majorityMediaType(
      capture.media.map((m) => (m.type === "video" ? "video" : "image")),
    ),
    publishedAt:
      publishedAt && Number.isFinite(publishedAt.getTime())
        ? publishedAt
        : null,
    lang: null,
  };
}
