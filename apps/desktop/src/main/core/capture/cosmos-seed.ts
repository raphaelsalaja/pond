import type { JsonValue } from "@pond/schema/json";
import type { RawJson } from "@pond/schema/raw";
import type { EnqueueSeed } from "../pipeline/seed";
import { inPageCosmosNormalize } from "../refresh/harvest/cosmos/normalize";
import { captureFromPageDom } from "../refresh/harvest/from-page";
import { browserValidators } from "../refresh/harvest/lib/browser-validation";

const normalize = inPageCosmosNormalize(browserValidators);

/**
 * Reads Cosmos's own object for an element, the `MediaElementTile` or
 * `WebsiteElementTile` its GraphQL API returns, with the tile reader Library
 * harvest uses. A tile for another element, or one without media, reads as nothing.
 */
export function cosmosSeedFromTile(
  post: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  const element = normalize.elementFromTile(post);
  if (element?.sourceId !== sourceId || !element.mediaUrls?.length) {
    return null;
  }
  const meta: Record<string, string> = {};
  if (element.authorName) meta.authorName = element.authorName;
  if (element.authorUrl) meta.authorUrl = element.authorUrl;
  if (element.authorAvatar) meta.authorAvatar = element.authorAvatar;
  const url = `https://www.cosmos.so/e/${sourceId}`;
  const capture = captureFromPageDom(
    {
      title: element.title,
      description: element.description,
      author: element.author,
      mediaUrl: element.mediaUrl,
      mediaUrls: element.mediaUrls,
      mediaType: element.mediaType,
      meta,
    },
    { source: "cosmos", url, sourceId },
  );
  if (!capture?.media.length) return null;
  const rawJson: RawJson = {
    capture,
    extractorId: "cosmos-seed",
    extractedAt: new Date().toISOString(),
  };
  return {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: capture.author?.name ?? element.author ?? null,
    mediaUrl: capture.media[0]?.url ?? null,
    mediaType: capture.media[0]?.type === "video" ? "video" : "image",
    publishedAt: null,
    lang: null,
  };
}
