import { isRecord } from "./json";
import type { JsonRecord, JsonValue } from "./json";

/** About a long scroll of a feed; older posts have usually scrolled out of reach. */
const POSTS_KEPT = 400;

export interface PostCache {
  remember(id: string, post: JsonRecord, now?: number): void;
  /** The Seed payload for a post the page received, or nothing when it never did. */
  seedFor(id: string | null | undefined): JsonValue | undefined;
}

/**
 * Keeps the posts the site's own API returned to the page, newest last, so a
 * relay can send the one you just liked or saved as a Seed. The page owns these
 * objects and they are never changed here.
 */
export function createPostCache(
  source:
    | "twitter"
    | "threads"
    | "instagram"
    | "tiktok"
    | "pinterest"
    | "cosmos"
    | "reddit"
    | "youtube"
    | "github"
    | "substack"
    | "arena",
  limit = POSTS_KEPT,
): PostCache {
  const posts = new Map<string, { post: JsonRecord; observedAt: number }>();
  return {
    remember(id, post, now = Date.now()) {
      posts.delete(id);
      posts.set(id, { post, observedAt: now });
      while (posts.size > limit) {
        const oldest = posts.keys().next();
        if (oldest.done) break;
        posts.delete(oldest.value);
      }
    },
    seedFor(id) {
      const kept = id ? posts.get(id) : undefined;
      if (!kept) return undefined;
      return { source, observedAt: kept.observedAt, post: kept.post };
    },
  };
}

/** Visits every object in a parsed API response, parents before children, without descending into `skipKeys`. */
export function walkRecords(
  value: JsonValue,
  visit: (node: JsonRecord) => void,
  skipKeys: ReadonlySet<string> = new Set(),
): void {
  if (Array.isArray(value)) {
    for (const child of value) walkRecords(child, visit, skipKeys);
    return;
  }
  if (!isRecord(value)) return;
  visit(value);
  for (const [key, child] of Object.entries(value)) {
    if (!skipKeys.has(key)) walkRecords(child, visit, skipKeys);
  }
}
