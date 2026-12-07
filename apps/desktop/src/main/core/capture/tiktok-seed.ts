import type { JsonValue } from "@pond/schema/json";
import { majorityMediaType } from "@pond/schema/media-type";
import type { RawJson } from "@pond/schema/raw";
import type { EnqueueSeed } from "../pipeline/seed";
import { captureFromPageDom } from "../refresh/harvest/from-page";
import { browserValidators } from "../refresh/harvest/lib/browser-validation";
import { inPageTiktokNormalize } from "../refresh/harvest/tiktok/normalize";

const normalize = inPageTiktokNormalize(browserValidators);

/**
 * Reads TikTok's own object for a post, the `itemStruct` its web API's item
 * lists and detail reads return, with the parser single-post harvest uses.
 * An object for another post, or one without an author and media, reads as nothing.
 */
export function tiktokSeedFromItem(
  post: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  const item = browserValidators.tiktokItem.safeParse(post);
  if (!item.success || item.data.id !== sourceId) return null;
  const page = normalize.normalizeItem(post);
  if (!page?.author || !page.mediaUrls?.length) return null;
  const url = `https://www.tiktok.com/${page.author}/${page.mediaType === "image" ? "photo" : "video"}/${sourceId}`;
  const capture = captureFromPageDom(page, { source: "tiktok", url, sourceId });
  if (!capture) return null;
  const rawJson: RawJson = {
    capture,
    extractorId: "tiktok-seed",
    extractedAt: new Date().toISOString(),
  };
  const publishedAt = capture.publishedAt
    ? new Date(capture.publishedAt)
    : null;
  return {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: capture.author?.name ?? page.author,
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
