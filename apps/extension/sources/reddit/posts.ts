import { asText, isRecord, parseJsonValue } from "@/utils/json";
import type { JsonRecord, JsonValue } from "@/utils/json";
import { walkRecords } from "@/utils/post-cache";
import type { PostCache } from "@/utils/post-cache";

const POST_ID_RE = /^[a-z0-9]+$/i;

/** Only bodies that carry a post are worth parsing. */
const POST_MARK = /"kind"\s*:\s*"t3"/;

/** Comment trees hold no posts. */
const NOT_POSTS = new Set(["replies"]);

/** Reddit's API object for a post: a `t3` thing around the post's data. */
function postIdOf(node: JsonRecord): string | undefined {
  if (node.kind !== "t3" || !isRecord(node.data)) return undefined;
  const id = asText(node.data.id);
  return id && POST_ID_RE.test(id) ? id : undefined;
}

/** Remembers every post in a JSON API response the page received, such as a listing or a post's comments page. */
export function rememberRedditPosts(
  body: string | null,
  posts: PostCache,
  now = Date.now(),
): void {
  if (!body || !POST_MARK.test(body)) return;
  const json = parseJsonValue(body);
  if (json === null) return;
  walkRecords(
    json,
    (node) => {
      const id = postIdOf(node);
      if (id) posts.remember(id, node, now);
    },
    NOT_POSTS,
  );
}

/** The post id in a Reddit post URL, such as `/r/x/comments/<id>/…` or `redd.it/<id>`. */
export function redditPostIdFromUrl(url: string): string | null {
  return /(?:\/comments\/|redd\.it\/)([a-z0-9]+)/i.exec(url)?.[1] ?? null;
}

/**
 * The Seed for a saved post. New Reddit renders posts as HTML, so a post the
 * page never received as JSON is read once from Reddit's own JSON for it, with
 * the browser's session. A failed read sends no Seed and the Save harvests.
 */
export function createRedditSeeds(
  posts: PostCache,
  readPostJson: (id: string) => Promise<string | null>,
): (id: string) => Promise<JsonValue | undefined> {
  const pending = new Map<string, Promise<JsonValue | undefined>>();
  return (id) => {
    const kept = posts.seedFor(id);
    if (kept) return Promise.resolve(kept);
    const inFlight = pending.get(id);
    if (inFlight) return inFlight;
    const read = readPostJson(id)
      .then((body) => {
        rememberRedditPosts(body, posts);
        return posts.seedFor(id);
      })
      .catch(() => undefined)
      .finally(() => pending.delete(id));
    pending.set(id, read);
    return read;
  };
}
