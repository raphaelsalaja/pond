import type { JsonValue } from "@pond/schema/json";
import { majorityMediaType } from "@pond/schema/media-type";
import type { RawJson } from "@pond/schema/raw";
import { arenaLinkUrl } from "@shared/web-page-save";
import type { EnqueueSeed } from "../pipeline/seed";
import {
  ArenaBlockSchema,
  captureFromBlock,
} from "../refresh/harvest/arena/api";

/**
 * Reads Are.na's own API object for a block, the one its v2 API returns, with
 * the parser block harvest uses. A block for another id, or one with no title,
 * text or image, reads as nothing. So does a Link block: its Save is the page
 * it links to, which only a harvest reads.
 */
export function arenaSeedFromBlock(
  post: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  const capture = captureFromBlock(ArenaBlockSchema.parse(post));
  if (capture?.id !== sourceId || arenaLinkUrl(capture)) return null;
  if (!capture.title && !capture.description && capture.media.length === 0) {
    return null;
  }
  const rawJson: RawJson = {
    capture,
    extractorId: "arena-seed",
    extractedAt: new Date().toISOString(),
  };
  const first = capture.media[0];
  const publishedAt = capture.publishedAt
    ? new Date(capture.publishedAt)
    : null;
  return {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: capture.author?.name ?? capture.author?.handle ?? null,
    mediaUrl: first?.url ?? null,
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
