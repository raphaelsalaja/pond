import { captureWithSeed, installInterceptor } from "@/utils/intercept";
import type { RequestLens } from "@/utils/intercept";
import { asNumber, asText, isRecord, parseJsonValue } from "@/utils/json";
import type { JsonValue } from "@/utils/json";
import { createPostCache } from "@/utils/post-cache";
import { rememberTiktokPosts, seedFromPagePayloads } from "./posts";

/** Match the favorite/collect verb at the end of any /api/ path so prefix reshuffles keep matching. */
const FAVORITE_RE = /\/api\/(?:[a-z_]+\/)*(?:favorite|collect)\/?(?:\?|$)/i;
/** TikTok likes POST to /digg. */
const DIGG_RE = /\/api\/(?:[a-z_]+\/)*digg\/?(?:\?|$)/i;
/** Feed/detail payloads that carry author handles; TikTok reshuffles these often and uses POST as well as GET. */
const FEED_RE =
  /\/api\/(?:[a-z_]+\/)*(?:aweme|item|feed|post|recommend|detail|list)/i;

const ID_KEYS = ["aweme_id", "awemeId", "item_id", "itemId"] as const;

function awemeIdFromUrl(url: string): string | null {
  try {
    const u = new URL(url, location.href);
    for (const key of ID_KEYS) {
      const v = u.searchParams.get(key);
      if (v) return v;
    }
    return null;
  } catch {
    return null;
  }
}

/** Newer endpoints send the id in the POST body rather than the query string. */
async function awemeIdFromBody(req: RequestLens): Promise<string | null> {
  let body: string | null;
  try {
    body = await req.readBody();
  } catch {
    return null;
  }
  if (!body) return null;
  try {
    const params = new URLSearchParams(body);
    for (const key of ID_KEYS) {
      const v = params.get(key);
      if (v) return v;
    }
  } catch {
    /* not form-encoded */
  }
  const json = parseJsonValue(body);
  if (isRecord(json)) {
    for (const key of ID_KEYS) {
      const text = asText(json[key]);
      if (text) return text;
      const numeric = asNumber(json[key]);
      if (numeric !== undefined) return String(numeric);
    }
  }
  return null;
}

function isFavoriteType(url: string): boolean {
  try {
    /** type=1 adds, type=0 removes; absent on endpoints that don't use it. */
    const t = new URL(url, location.href).searchParams.get("type");
    return t === "1" || t === null;
  } catch {
    return true;
  }
}

function postPathFromLocation(id: string): string | null {
  try {
    const m = location.pathname.match(/^\/@([^/]+)/);
    if (!m?.[1]) return null;
    const photo = location.pathname.endsWith(`/photo/${id}`);
    return postPath(m[1], photo, id);
  } catch {
    return null;
  }
}

/** FYP and related surfaces keep `/@handle/video/{id}` links even when the location bar does not. */
function postPathFromDom(id: string): string | null {
  try {
    const anchors = document.querySelectorAll<HTMLAnchorElement>(
      `a[href*="/video/${id}"], a[href*="/photo/${id}"]`,
    );
    for (const a of anchors) {
      const href = a.getAttribute("href") ?? a.href;
      const m = href.match(/\/@([^/]+)\/(video|photo)\/\d+/);
      if (m?.[1]) return postPath(m[1], m[2] === "photo", id);
    }
    return null;
  } catch {
    return null;
  }
}

function postPath(username: string, photo: boolean, id: string): string {
  return `@${username}/${photo ? "photo" : "video"}/${id}`;
}

/** Reads a post in a feed payload, where only photo posts carry their images. */
export function postFromNode(
  node: JsonValue,
): { id: string; path: string } | null {
  if (!isRecord(node) || !isRecord(node.author)) return null;
  const { author } = node;
  const rawId = node.aweme_id ?? node.awemeId ?? node.id;
  const handle = asText(author.unique_id ?? author.uniqueId ?? author.handle);
  if (!rawId || !handle) return null;
  const id = String(rawId);
  const photo = isRecord(node.imagePost ?? node.image_post_info);
  return { id, path: postPath(handle, photo, id) };
}

/** The hydration a post page is rendered with, which holds the post opened directly. */
function pagePayloads(): Iterable<string> {
  return Array.from(
    document.querySelectorAll(
      "script#__UNIVERSAL_DATA_FOR_REHYDRATION__, script#SIGI_STATE",
    ),
    (script) => script.textContent ?? "",
  );
}

export function inject(): void {
  const pathByAwemeId = new Map<string, string>();
  const emitted = new Set<string>();
  const posts = createPostCache("tiktok");

  /** Reads a response once for both the post addresses and the posts themselves. */
  function remember(body: string | null): void {
    walkForAweme(parseJsonValue(body));
    rememberTiktokPosts(body, posts);
  }

  function walkForAweme(node: JsonValue): void {
    if (Array.isArray(node)) {
      for (const child of node) walkForAweme(child);
      return;
    }
    if (!isRecord(node)) return;
    const post = postFromNode(node);
    if (post) pathByAwemeId.set(post.id, post.path);
    for (const child of Object.values(node)) walkForAweme(child);
  }

  function emitPost(id: string, trigger: string): void {
    if (!id || emitted.has(id)) return;
    emitted.add(id);
    const path =
      pathByAwemeId.get(id) ??
      postPathFromDom(id) ??
      postPathFromLocation(id) ??
      `video/${id}`;
    const seed =
      posts.seedFor(id) ??
      seedFromPagePayloads(
        pagePayloads(),
        id,
        Math.round(performance.timeOrigin),
      );
    captureWithSeed(`https://www.tiktok.com/${path}`, trigger, seed);
  }

  installInterceptor({
    id: "tiktok",
    match: (req: RequestLens) =>
      FAVORITE_RE.test(req.url) ||
      DIGG_RE.test(req.url) ||
      FEED_RE.test(req.url),
    async onResponse(req, res) {
      if (!res.ok) return;
      if (DIGG_RE.test(req.url) && isFavoriteType(req.url)) {
        const id = awemeIdFromUrl(req.url) ?? (await awemeIdFromBody(req));
        if (id) {
          remember(await res.readText());
          emitPost(id, "tiktok:like");
        }
        return;
      }
      if (FAVORITE_RE.test(req.url) && isFavoriteType(req.url)) {
        const id = awemeIdFromUrl(req.url) ?? (await awemeIdFromBody(req));
        if (id) {
          remember(await res.readText());
          emitPost(id, "tiktok:favorite");
        }
        return;
      }
      if (FEED_RE.test(req.url)) {
        remember(await res.readText());
      }
    },
  });
}
