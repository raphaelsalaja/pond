import { isHTMLTag } from "@pond/ui/dom";
import { captureWithSeed, installInterceptor } from "@/utils/intercept";
import type { RequestLens } from "@/utils/intercept";
import {
  asText,
  at,
  isJsonValue,
  isRecord,
  parseJsonValue,
} from "@/utils/json";
import type { JsonRecord } from "@/utils/json";
import { createPostCache, walkRecords } from "@/utils/post-cache";
import type { PostCache } from "@/utils/post-cache";

/** x.com bookmarks a post with `BookmarkAdd`; its previous web client sent `CreateBookmark`. */
const CAPTURED = [
  /\/graphql\/[^/]+\/BookmarkAdd(?:$|\?|\/)/,
  /\/graphql\/[^/]+\/CreateBookmark(?:$|\?|\/)/,
  /\/graphql\/[^/]+\/FavoriteTweet(?:$|\?|\/)/,
  /\/BookmarkAdd(?:$|\?|\/)/,
  /\/CreateBookmark(?:$|\?|\/)/,
  /\/FavoriteTweet(?:$|\?|\/)/,
];

export function isCapturedEndpoint(url: string): boolean {
  return CAPTURED.some((re) => re.test(url));
}

/** Timelines, post pages, and search all reach the page as GraphQL, on x.com/i/api or api.x.com. */
const GRAPHQL_RE = /\/graphql\/[^/]+\/[A-Za-z]+(?:$|\?)/;

/** A stub (an id with no author or text) reads as an empty post, so only whole ones are kept. */
function isWholeTweet(node: JsonRecord): boolean {
  return (
    isRecord(node.core) && (isRecord(node.legacy) || isRecord(node.details))
  );
}

function tweetIdOf(node: JsonRecord): string | undefined {
  if (node.__typename === "Tweet") {
    return isWholeTweet(node) ? asText(node.rest_id) : undefined;
  }
  if (
    node.__typename === "TweetWithVisibilityResults" &&
    isRecord(node.tweet)
  ) {
    return isWholeTweet(node.tweet) ? asText(node.tweet.rest_id) : undefined;
  }
  return undefined;
}

/** Remembers every tweet in a response the page received, quoted ones included. */
export function rememberTweets(
  body: string | null,
  tweets: PostCache,
  now = Date.now(),
): void {
  if (!body?.includes('"rest_id"')) return;
  const json = parseJsonValue(body);
  if (json === null) return;
  walkRecords(json, (node) => {
    const id = tweetIdOf(node);
    if (id) tweets.remember(id, node, now);
  });
}

/** A query x.com answered while rendering the page: `kind:"Result.Ok",value:"<GraphQL JSON>"` as a JS string literal. */
const STREAMED_RESULT_RE = /kind:"Result\.Ok",value:("(?:[^"\\]|\\.)*")/g;

/** JS string escapes JSON lacks; the stream writes `<` as `\x3C` so a post can't close its script. */
function jsonStringFrom(literal: string): string {
  return literal.replaceAll(
    /\\(x([\dA-Fa-f]{2})|[\s\S])/g,
    (pair: string, escape: string, hex?: string) => {
      if (hex) return `\\u00${hex}`;
      if (escape === "'") return "'";
      if (escape === "v") return String.raw`\u000b`;
      if (escape === "0") return String.raw`\u0000`;
      return pair;
    },
  );
}

/**
 * Remembers the tweets in a script x.com streamed into the page while rendering
 * it server-side, such as a post page opened directly or the first screen of a
 * timeline. Those answers never pass through `fetch`, and the scripts remove
 * themselves once they run.
 */
export function rememberStreamedTweets(
  script: string,
  tweets: PostCache,
  now = Date.now(),
): void {
  if (!script.includes("Result.Ok") || !script.includes("rest_id")) return;
  for (const [, literal] of script.matchAll(STREAMED_RESULT_RE)) {
    if (!literal) continue;
    const body = asText(parseJsonValue(jsonStringFrom(literal)) ?? undefined);
    if (body) rememberTweets(body, tweets, now);
  }
}

/** Reads each script as the parser adds it, until the server-rendered page is complete. */
export function watchStreamedScripts(
  tweets: PostCache,
  page: Document = document,
): void {
  const read = (records: Array<MutationRecord>) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (isHTMLTag(node, "script") && !node.src) {
          rememberStreamedTweets(node.text, tweets);
        }
      }
    }
  };
  const observer = new MutationObserver(read);
  observer.observe(page, { childList: true, subtree: true });
  page.addEventListener(
    "DOMContentLoaded",
    () => {
      read(observer.takeRecords());
      observer.disconnect();
    },
    { once: true },
  );
}

export function triggerForUrl(
  url: string,
): "twitter:like" | "twitter:bookmark" {
  return /FavoriteTweet/.test(url) ? "twitter:like" : "twitter:bookmark";
}

export function extractTweetId(body: string | null): string | null {
  if (!body) return null;
  try {
    const parsed: unknown = JSON.parse(body);
    const json = isJsonValue(parsed) ? parsed : null;
    const id =
      at(json, "variables", "tweet_id") ??
      at(json, "variables", "tweetId") ??
      at(json, "variables", "id");
    return id ? String(id) : null;
  } catch {
    const m = body.match(/"tweet_?[Ii]d"\s*:\s*"?(\d+)"?/);
    return m?.[1] ?? null;
  }
}

export function inject(): void {
  const tweets = createPostCache("twitter");
  watchStreamedScripts(tweets);
  installInterceptor({
    id: "twitter",
    match: (req: RequestLens) =>
      isCapturedEndpoint(req.url)
        ? req.method === "POST"
        : GRAPHQL_RE.test(req.url),
    async onResponse(req, res) {
      if (!res.ok) return;
      if (!isCapturedEndpoint(req.url)) {
        rememberTweets(await res.readText(), tweets);
        return;
      }
      const id = extractTweetId(await req.readBody());
      if (id) {
        captureWithSeed(
          `https://x.com/i/web/status/${id}`,
          triggerForUrl(req.url),
          tweets.seedFor(id),
        );
      }
    },
  });
}
