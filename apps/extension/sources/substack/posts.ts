import { asNumber, asText, isRecord, parseJsonValue } from "@/utils/json";
import type { JsonRecord, JsonValue } from "@/utils/json";
import { walkRecords } from "@/utils/post-cache";
import type { PostCache } from "@/utils/post-cache";

/** The fields Pond reads from a post; the rest (comments, recommendations, podcast data) would only fill the Seed. */
const POST_FIELDS = [
  "id",
  "slug",
  "title",
  "subtitle",
  "description",
  "post_date",
  "canonical_url",
  "cover_image",
  "body_html",
  "audience",
  "wordcount",
  "truncated_body_text",
  "publication_id",
  "reaction_count",
  "comment_count",
  "publishedBylines",
];
const PUBLICATION_FIELDS = [
  "id",
  "name",
  "subdomain",
  "custom_domain",
  "logo_url",
];

/** Only bodies that carry a post are worth parsing. */
const POST_MARK = '"post_date"';

function pick(node: JsonRecord, fields: ReadonlyArray<string>): JsonRecord {
  const out: JsonRecord = {};
  for (const field of fields) {
    const value = node[field];
    if (value !== undefined) out[field] = value;
  }
  return out;
}

/** Substack's object for a post: a numeric id, its slug, a title, and a publish date. */
function postIdOf(node: JsonRecord): string | undefined {
  const id = asNumber(node.id);
  if (id === undefined || !Number.isSafeInteger(id)) return undefined;
  if (!asText(node.slug) || !asText(node.title) || !("post_date" in node)) {
    return undefined;
  }
  return String(id);
}

function publicationIdOf(node: JsonRecord): number | undefined {
  const id = asNumber(node.id);
  return id !== undefined && asText(node.subdomain) ? id : undefined;
}

/** The Seed payload for a post: the post and its publication, the shape Substack's `posts/by-id` API returns. */
function substackPost(
  post: JsonRecord,
  publication: JsonValue | undefined,
): JsonRecord {
  return {
    post: pick(post, POST_FIELDS),
    publication: isRecord(publication)
      ? pick(publication, PUBLICATION_FIELDS)
      : null,
  };
}

/** Remembers every post in an API response the page received, such as the reader feed, an inbox, or a post. */
export function rememberSubstackPosts(
  body: string | null,
  posts: PostCache,
  now = Date.now(),
): void {
  if (!body?.includes(POST_MARK)) return;
  const json = parseJsonValue(body);
  if (json === null) return;
  const publications = new Map<number, JsonRecord>();
  walkRecords(json, (node) => {
    const id = publicationIdOf(node);
    if (id !== undefined) publications.set(id, node);
  });
  walkRecords(json, (node) => {
    const id = postIdOf(node);
    if (!id) return;
    const publicationId = asNumber(node.publication_id);
    const publication =
      publicationId === undefined ? undefined : publications.get(publicationId);
    posts.remember(id, substackPost(node, publication), now);
  });
}

/**
 * The Seed for the post a publication page rendered from its preloads rather
 * than an API response, such as a post page opened directly. `observedAt` is
 * when the page loaded.
 */
export function seedFromPreloads(
  preloads: JsonValue | undefined,
  id: string,
  observedAt: number,
): JsonValue | undefined {
  if (!isRecord(preloads)) return undefined;
  const post = preloads.post;
  if (!isRecord(post) || postIdOf(post) !== id) return undefined;
  return {
    source: "substack",
    observedAt,
    post: substackPost(post, preloads.pub),
  };
}
