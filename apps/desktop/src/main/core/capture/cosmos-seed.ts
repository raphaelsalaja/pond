import type { JsonValue } from "@pond/schema/json";
import type { RawJson } from "@pond/schema/raw";
import type { EnqueueSeed } from "../pipeline/seed";
import { captureFromTile } from "../refresh/harvest/cosmos/tiles";

/**
 * Reads Cosmos's own object for an element, the `MediaElementTile` or
 * `WebsiteElementTile` its GraphQL API returns, with the tile reader Library
 * harvest uses. A tile for another element, or one without media, reads as nothing.
 */
export function cosmosSeedFromTile(
  post: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  const capture = captureFromTile(post, sourceId);
  if (!capture) return null;
  const { name, handle } = capture.author ?? {};
  const rawJson: RawJson = {
    capture,
    extractorId: "cosmos-seed",
    extractedAt: new Date().toISOString(),
  };
  return {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: name ?? (handle ? `@${handle}` : null),
    mediaUrl: capture.media[0]?.url ?? null,
    mediaType: capture.media[0]?.type === "video" ? "video" : "image",
    publishedAt: null,
    lang: null,
  };
}
