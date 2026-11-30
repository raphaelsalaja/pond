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

const CAPTURED = [
  /\/graphql\/[^/]+\/CreateBookmark(?:$|\?|\/)/,
  /\/graphql\/[^/]+\/FavoriteTweet(?:$|\?|\/)/,
  /\/CreateBookmark(?:$|\?|\/)/,
  /\/FavoriteTweet(?:$|\?|\/)/,
];

function isCapturedEndpoint(url: string): boolean {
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

function triggerForUrl(url: string): "twitter:like" | "twitter:bookmark" {
  return /FavoriteTweet/.test(url) ? "twitter:like" : "twitter:bookmark";
}

function extractTweetId(body: string | null): string | null {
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
