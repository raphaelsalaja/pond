import { asText, isRecord, parseJsonValue } from "@/utils/json";
import type { JsonRecord, JsonValue } from "@/utils/json";
import { walkRecords } from "@/utils/post-cache";
import type { PostCache } from "@/utils/post-cache";

const SHORTCODE_RE = /^[A-Za-z0-9_-]+$/;

/** Carousel slides are part of the post around them. */
const NOT_POSTS = new Set(["carousel_media"]);

/** Only bodies that carry a post's media are worth parsing. */
const MEDIA_MARK = '"image_versions2"';

/** Instagram's media object for a post: a shortcode, its author, and its media. */
function shortcodeOf(node: JsonRecord): string | undefined {
  const code = asText(node.code);
  if (!code || !SHORTCODE_RE.test(code)) return undefined;
  if (!isRecord(node.user) && !isRecord(node.owner)) return undefined;
  if (
    !isRecord(node.image_versions2) &&
    !Array.isArray(node.carousel_media) &&
    !Array.isArray(node.video_versions)
  ) {
    return undefined;
  }
  return code;
}

function parseBody(body: string): JsonValue | null {
  return parseJsonValue(body.replace(/^for \(;;\);/, ""));
}

/** Remembers every post in an API response the page received, such as a feed page or a post's details. */
export function rememberInstagramPosts(
  body: string | null,
  posts: PostCache,
  now = Date.now(),
): void {
  if (!body?.includes(MEDIA_MARK)) return;
  const json = parseBody(body);
  if (json === null) return;
  walkRecords(
    json,
    (node) => {
      const code = shortcodeOf(node);
      if (code) posts.remember(code, node, now);
    },
    NOT_POSTS,
  );
}

/**
 * The Seed for a post that reached the page server-rendered rather than through
 * the API, such as a post page opened directly. `payloads` are the texts of the
 * page's JSON scripts, and `observedAt` is when the page loaded.
 */
export function seedFromPagePayloads(
  payloads: Iterable<string>,
  code: string | null,
  observedAt: number,
): JsonValue | undefined {
  if (!code) return undefined;
  for (const text of payloads) {
    if (!text.includes(MEDIA_MARK) || !text.includes(code)) continue;
    const json = parseBody(text);
    if (json === null) continue;
    let found: JsonRecord | undefined;
    walkRecords(
      json,
      (node) => {
        if (!found && shortcodeOf(node) === code) found = node;
      },
      NOT_POSTS,
    );
    if (found) return { source: "instagram", observedAt, post: found };
  }
  return undefined;
}
