import type { JsonValue } from "@pond/schema/json";
import type { RawJson } from "@pond/schema/raw";
import type { EnqueueSeed } from "../pipeline/seed";
import {
  captureFromPost,
  PostByIdSchema,
} from "../refresh/harvest/substack/normalize";

const SLUG_ID_RE = /^([a-z0-9-]+)\.substack\.com\/p\/([A-Za-z0-9_-]+)$/i;

/**
 * Reads Substack's own object for a post, `{ post, publication }` as its
 * `posts/by-id` API and a post page's preloads carry it, with the parser
 * single-post harvest uses. A post other than the one at `sourceId`, or one
 * without a title or any text, reads as nothing.
 */
export function substackSeedFromPost(
  value: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  const parsed = PostByIdSchema.safeParse(value);
  if (!parsed.success) return null;
  const { post, publication } = parsed.data;
  let url: string;
  const slugPath = SLUG_ID_RE.exec(sourceId);
  if (slugPath) {
    const [, subdomain, slug] = slugPath;
    if (
      post.slug !== slug ||
      publication?.subdomain?.toLowerCase() !== subdomain?.toLowerCase()
    ) {
      return null;
    }
    url = `https://${sourceId}`;
  } else {
    if (sourceId !== `p-${post.id}`) return null;
    url = `https://substack.com/home/post/${sourceId}`;
  }
  const capture = captureFromPost(post, publication, sourceId, url);
  if (!capture.title || !capture.description) return null;
  const rawJson: RawJson = {
    capture,
    extractorId: "substack-seed",
    extractedAt: new Date().toISOString(),
  };
  const publishedAt = capture.publishedAt
    ? new Date(capture.publishedAt)
    : null;
  const mediaUrl = capture.media[0]?.url ?? null;
  return {
    rawJson,
    title: capture.title,
    description: capture.description,
    author: capture.author?.name ?? null,
    mediaUrl,
    mediaType: mediaUrl ? "image" : null,
    publishedAt:
      publishedAt && Number.isFinite(publishedAt.getTime())
        ? publishedAt
        : null,
    lang: null,
  };
}
