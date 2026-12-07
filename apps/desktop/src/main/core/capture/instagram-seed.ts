import type { JsonValue } from "@pond/schema/json";
import { majorityMediaType } from "@pond/schema/media-type";
import type { RawJson } from "@pond/schema/raw";
import type { EnqueueSeed } from "../pipeline/seed";
import { captureFromPageDom } from "../refresh/harvest/from-page";
import { inPageInstagramNormalize } from "../refresh/harvest/instagram/normalize";
import { browserValidators } from "../refresh/harvest/lib/browser-validation";

const normalize = inPageInstagramNormalize(browserValidators);

/**
 * Reads Instagram's own media object for a post, the one its web API returns
 * for feeds and post pages, with the parser single-post harvest uses. A node
 * for another post, or one without an author and media, reads as nothing.
 */
export function instagramSeedFromNode(
  post: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  const parsed = browserValidators.instagramNode.safeParse(post);
  if (!parsed.success) return null;
  const entry = normalize.normalizeMediaNode(parsed.data);
  if (entry?.sourceId !== sourceId || !entry.author || !entry.mediaUrls) {
    return null;
  }
  const capture = captureFromPageDom(entry, {
    source: "instagram",
    url: entry.url,
    sourceId,
  });
  if (!capture) return null;
  const rawJson: RawJson = {
    capture,
    extractorId: "instagram-seed",
    extractedAt: new Date().toISOString(),
  };
  const publishedAt = capture.publishedAt
    ? new Date(capture.publishedAt)
    : null;
  return {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: capture.author?.name ?? entry.author,
    mediaUrl: capture.media[0]?.url ?? null,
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
