import { asText, isRecord, parseJsonValue } from "@/utils/json";
import type { JsonRecord, JsonValue } from "@/utils/json";
import { walkRecords } from "@/utils/post-cache";
import type { PostCache } from "@/utils/post-cache";

const POST_ID_RE = /^\d+$/;

/** Only bodies that carry a post's author are worth parsing. */
const POST_MARK = '"uniqueId"';

/** TikTok's web object for a post (`itemStruct`): a numeric id, its author, and a video or photos. */
function postIdOf(node: JsonRecord): string | undefined {
  const id = asText(node.id);
  if (!id || !POST_ID_RE.test(id)) return undefined;
  if (!isRecord(node.author) || !asText(node.author.uniqueId)) return undefined;
  if (!isRecord(node.video) && !isRecord(node.imagePost)) return undefined;
  return id;
}

/** Remembers every post in an API response the page received, such as a For You page or a post's details. */
export function rememberTiktokPosts(
  body: string | null,
  posts: PostCache,
  now = Date.now(),
): void {
  if (!body?.includes(POST_MARK)) return;
  const json = parseJsonValue(body);
  if (json === null) return;
  walkRecords(json, (node) => {
    const id = postIdOf(node);
    if (id) posts.remember(id, node, now);
  });
}

/**
 * The Seed for a post that reached the page server-rendered rather than through
 * the API, such as a video page opened directly. `payloads` are the texts of the
 * page's hydration scripts, and `observedAt` is when the page loaded.
 */
export function seedFromPagePayloads(
  payloads: Iterable<string>,
  id: string | null,
  observedAt: number,
): JsonValue | undefined {
  if (!id) return undefined;
  for (const text of payloads) {
    if (!text.includes(POST_MARK) || !text.includes(id)) continue;
    const json = parseJsonValue(text);
    if (json === null) continue;
    let found: JsonRecord | undefined;
    walkRecords(json, (node) => {
      if (!found && postIdOf(node) === id) found = node;
    });
    if (found) return { source: "tiktok", observedAt, post: found };
  }
  return undefined;
}
