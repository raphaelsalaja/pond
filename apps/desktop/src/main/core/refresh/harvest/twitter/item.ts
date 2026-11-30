import type { JsonValue } from "@pond/schema/json";
import type { Capture } from "@pond/schema/raw";
import log from "electron-log/main.js";
import { z } from "zod";
import {
  captureFromTweetDraft,
  draftFromDomHarvest,
  draftFromRichPost,
} from "../../../capture/tweet-draft";
import {
  HARVEST_NOT_FOUND,
  HARVEST_RATE_LIMITED,
  parsePageBlob,
} from "../from-page";
import type { HarvestAdaptCtx } from "../from-page";
import { draftFromRichTweet } from "./draft";
import { parseBookmarksResponses, POST_RESPONSE_KEYS } from "./graphql";
import { harvestSource } from "./item-source";
import { inPageTwitterNormalize } from "./normalize";
import { inPageTwitterSsr } from "./ssr";

/** The post page's own TweetResultByRestId/TweetDetail bodies, from the preload hook or the server-rendered HTML. */
const TweetResponsesSchema = z.object({
  tweetResponses: z.array(z.string()).min(1),
});

export function adapt(raw: JsonValue, ctx: HarvestAdaptCtx): Capture | null {
  const responses = TweetResponsesSchema.safeParse(raw);
  if (responses.success) {
    const rich = parseBookmarksResponses(
      responses.data.tweetResponses.map((body) => ({ url: ctx.url, body })),
    ).get(ctx.sourceId);
    if (rich) {
      return captureFromTweetDraft(draftFromRichPost(draftFromRichTweet(rich)));
    }
    log.warn("[pond twitter] post responses did not hold the post", {
      sourceId: ctx.sourceId,
      dataKeys: responses.data.tweetResponses.map(responseDataKeys),
    });
    return null;
  }
  const page = parsePageBlob(raw);
  if (!page) return null;
  return captureFromTweetDraft(
    draftFromDomHarvest({
      source: "twitter",
      id: ctx.sourceId,
      url: ctx.url,
      ...page,
    }),
  );
}

/** The top-level `data` keys of a response, so a log says which response it was without the post's content. */
function responseDataKeys(body: string): string {
  try {
    const data = ResponseDataSchema.parse(JSON.parse(body)).data;
    return data ? Object.keys(data).join(",") || "empty data" : "no data";
  } catch {
    return "not JSON";
  }
}

const ResponseDataSchema = z.object({
  data: z.record(z.string(), z.json()).optional().catch(undefined),
});

export function buildExpression(tweetId: string): string {
  const normSrc = `(${inPageTwitterNormalize.toString()})()`;
  const ssrSrc = `(${inPageTwitterSsr.toString()})()`;
  const fnSrc = harvestSource();
  const notFound = JSON.stringify(HARVEST_NOT_FOUND);
  const rateLimited = JSON.stringify(HARVEST_RATE_LIMITED);
  const postKeys = JSON.stringify(POST_RESPONSE_KEYS);
  return `(async () => {
    const norm = ${normSrc};
    const ssr = ${ssrSrc};
    const fn = ${fnSrc};
    const tweetId = ${JSON.stringify(tweetId)};
    const postKeys = ${postKeys};
    const aboutPost = (b) => typeof b === 'string' && b.includes('"rest_id":"' + tweetId + '"');
    /** A response the parser can't read must not stand in for the page, or it skips the server-rendered and DOM reads that would have worked. */
    const readable = (b) => postKeys.some((k) => b.includes('"' + k + '"'));
    const tweetCaptures = () => globalThis.__pondTweetCaptures || [];
    const hookedBodies = () => tweetCaptures().map((c) => c && c.body).filter(aboutPost);
    const hooked = () => hookedBodies().filter(readable);
    const failure = () => {
      const statuses = tweetCaptures().map((c) => c && c.status);
      if (statuses.includes(429)) return ${rateLimited};
      if (statuses.includes(404) || statuses.includes(410)) return ${notFound};
      return null;
    };
    /** x-web has no test ids to scrape, so prefer the post's GraphQL response the preload hook keeps. */
    const hookDeadline = Date.now() + 1_500;
    while (Date.now() < hookDeadline) {
      if (failure()) return failure();
      if (hooked().length > 0) return { tweetResponses: hooked() };
      await new Promise(r => setTimeout(r, 250));
    }
    /** A post page opened directly is server-rendered, so its responses only exist in the HTML. */
    try {
      const res = await fetch(location.href, { credentials: 'include' });
      if (res.status === 429) return ${rateLimited};
      if (res.status === 404 || res.status === 410) return ${notFound};
      const bodies = res.ok ? ssr.ssrResponseBodies(await res.text()).filter(aboutPost).filter(readable) : [];
      if (bodies.length > 0) return { tweetResponses: bodies };
    } catch (e) {}
    const responseDeadline = Date.now() + 8_500;
    while (Date.now() < responseDeadline) {
      if (failure()) return failure();
      if (hooked().length > 0) return { tweetResponses: hooked() };
      await new Promise(r => setTimeout(r, 250));
    }
    const articleDeadline = Date.now() + 12_000;
    let article = null;
    while (Date.now() < articleDeadline) {
      const a = document.querySelector('a[href*="/status/' + tweetId + '"]');
      const candidate = a && a.closest('article');
      if (candidate) { article = candidate; break; }
      await new Promise(r => setTimeout(r, 250));
    }
    if (article) {
      /** Twitter lazy-loads grid/carousel images, so the first <img> appears well before the rest; wait until the media element count stays stable or the deadline hits. */
      const countMedia = () => article.querySelectorAll(
        '[data-testid="tweetPhoto"] img, video, [data-testid="videoPlayer"] img, [data-testid="videoComponent"] img'
      ).length;
      const mediaDeadline = Date.now() + 8_000;
      const stableMs = 800;
      let lastCount = 0;
      let stableSince = 0;
      while (Date.now() < mediaDeadline) {
        const count = countMedia();
        if (count > 0) {
          if (count === lastCount) {
            if (stableSince === 0) stableSince = Date.now();
            if (Date.now() - stableSince >= stableMs) break;
          } else {
            lastCount = count;
            stableSince = 0;
          }
        }
        await new Promise(r => setTimeout(r, 200));
      }
    }
    let page = null;
    try { page = fn(tweetId, norm); } catch (e) {}
    if (page) return page;
    /** Hand back what the hook saw anyway, so the log names the response Pond couldn't read. */
    const seen = hookedBodies();
    return seen.length > 0 ? { tweetResponses: seen } : null;
  })()`;
}
