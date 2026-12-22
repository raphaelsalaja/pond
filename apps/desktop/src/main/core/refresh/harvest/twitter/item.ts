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
import { attachArticle, draftFromRichTweet } from "./draft";
import { parseBookmarksResponses, POST_RESPONSE_KEYS } from "./graphql";
import { harvestSource, readTwitterArticle } from "./item-source";
import { inPageTwitterNormalize } from "./normalize";
import { inPageTwitterSsr } from "./ssr";

/** The post page's own TweetResultByRestId/TweetDetail bodies, from the preload hook or the server-rendered HTML. */
const TweetResponsesSchema = z.object({
  tweetResponses: z.array(z.string()).min(1),
});

const ArticlePageSchema = z.object({
  articlePage: z.object({
    title: z.string().min(1),
    description: z.string().optional(),
    imageUrl: z.string().url().optional(),
    handle: z
      .string()
      .regex(/^[A-Za-z0-9_]+$/)
      .optional(),
  }),
});

export function adapt(raw: JsonValue, ctx: HarvestAdaptCtx): Capture | null {
  const article = ArticlePageSchema.safeParse(raw);
  const articlePage = article.success ? article.data.articlePage : undefined;
  const responses = TweetResponsesSchema.safeParse(raw);
  if (responses.success) {
    const rich = parseBookmarksResponses(
      responses.data.tweetResponses.map((body) => ({ url: ctx.url, body })),
    ).get(ctx.sourceId);
    if (rich) {
      if (articlePage) {
        const { title, description, imageUrl } = articlePage;
        rich.article = {
          title: rich.article?.title ?? title,
          description: rich.article?.description ?? description,
          imageUrl: rich.article?.imageUrl ?? imageUrl,
        };
      }
      const draft = draftFromRichPost(draftFromRichTweet(rich));
      if (articlePage) {
        if (!draft.author?.handle && articlePage.handle) {
          draft.author = {
            ...draft.author,
            handle: articlePage.handle,
            name: draft.author?.name || articlePage.handle,
            profileUrl: `https://x.com/${articlePage.handle}`,
          };
        }
      }
      return captureFromTweetDraft(draft);
    }
    if (articlePage) return captureArticlePage(articlePage, ctx);
    log.warn("[pond twitter] post responses did not hold the post", {
      sourceId: ctx.sourceId,
      dataKeys: responses.data.tweetResponses.map(responseDataKeys),
    });
    return null;
  }
  const page = parsePageBlob(raw);
  if (!page) return articlePage ? captureArticlePage(articlePage, ctx) : null;
  const draft = draftFromDomHarvest({
    source: "twitter",
    id: ctx.sourceId,
    url: ctx.url,
    ...page,
  });
  if (articlePage) {
    const { handle, ...article } = articlePage;
    attachArticle(draft, article);
    if (handle && !draft.author?.handle) {
      draft.author = { ...draft.author, handle };
    }
  }
  return captureFromTweetDraft(draft);
}

/** Article-only pages still go through the shared tweet capture mapping. */
function captureArticlePage(
  { handle, ...article }: z.infer<typeof ArticlePageSchema>["articlePage"],
  ctx: HarvestAdaptCtx,
): Capture {
  const draft: Parameters<typeof captureFromTweetDraft>[0] = {
    source: "twitter",
    id: ctx.sourceId,
    url: ctx.url,
    media: [],
  };
  attachArticle(draft, article);
  if (handle) {
    draft.author = {
      handle,
      name: handle,
      profileUrl: `https://x.com/${handle}`,
    };
  }
  return captureFromTweetDraft(draft);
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
  const articleSrc = readTwitterArticle.toString();
  const notFound = JSON.stringify(HARVEST_NOT_FOUND);
  const rateLimited = JSON.stringify(HARVEST_RATE_LIMITED);
  const postKeys = JSON.stringify(POST_RESPONSE_KEYS);
  return `(async () => {
    const norm = ${normSrc};
    const ssr = ${ssrSrc};
    const fn = ${fnSrc};
    const readArticle = ${articleSrc};
    const tweetId = ${JSON.stringify(tweetId)};
    const postKeys = ${postKeys};
    const aboutPost = (b) => typeof b === 'string' && b.includes('"rest_id":"' + tweetId + '"');
    /** A response the parser can't read must not stand in for the page, or it skips the server-rendered and DOM reads that would have worked. */
    const readable = (b) => postKeys.some((k) => b.includes('"' + k + '"'));
    const tweetCaptures = () => globalThis.__pondTweetCaptures || [];
    const hookedBodies = () => tweetCaptures().map((c) => c && c.body).filter(aboutPost);
    const hooked = () => hookedBodies().filter(readable);
    const needsArticlePage = (body) => {
      try {
        const pending = [JSON.parse(body)];
        while (pending.length) {
          const node = pending.pop();
          if (!node || typeof node !== 'object') continue;
          if (node.__typename === 'Tweet' && (node.rest_id === tweetId || node.legacy?.id_str === tweetId)) {
            const article = node.article?.article_results?.result;
            if (article) return !article.title?.trim();
            const text = node.details?.full_text || node.legacy?.full_text || node.note_tweet?.note_tweet_results?.result?.text;
            const media = node.media_entities2 || node.legacy?.extended_entities?.media || node.legacy?.entities?.media;
            return !text?.trim() && !media?.length;
          }
          for (const value of Object.values(node)) if (value && typeof value === 'object') pending.push(value);
        }
      } catch (e) {}
      return false;
    };
    let fetchedArticle = null;
    const finish = async (bodies) => {
      const current = readArticle(document) || fetchedArticle;
      if (current) return { tweetResponses: bodies, articlePage: current };
      /** Another request counts against X's limits, so ask only when GraphQL has no article title, or nothing to show at all. */
      if (!bodies.some(needsArticlePage)) return { tweetResponses: bodies };
      try {
        const res = await fetch(location.href, { credentials: 'include' });
        if (res.status === 429) return ${rateLimited};
        if (res.ok) {
          const page = new DOMParser().parseFromString(await res.text(), 'text/html');
          const articlePage = readArticle(page);
          if (articlePage) return { tweetResponses: bodies, articlePage };
        }
      } catch (e) {}
      return { tweetResponses: bodies };
    };
    const failure = () => {
      const statuses = tweetCaptures().map((c) => c && c.status);
      if (statuses.includes(429)) return ${rateLimited};
      if (statuses.includes(404) || statuses.includes(410)) return ${notFound};
      return null;
    };
    /** The harvest is dropped whole after HARVEST_TIMEOUT_MS, so with an article in hand the waits for the rest of the post end sooner. */
    const startedAt = Date.now();
    const deadlineIn = (ms) => {
      const deadline = Date.now() + ms;
      return fetchedArticle ? Math.min(deadline, startedAt + 16_000) : deadline;
    };
    /** x-web has no test ids to scrape, so prefer the post's GraphQL response the preload hook keeps. */
    const hookDeadline = Date.now() + 1_500;
    while (Date.now() < hookDeadline) {
      if (failure()) return failure();
      if (hooked().length > 0) return await finish(hooked());
      await new Promise(r => setTimeout(r, 250));
    }
    /** A post page opened directly is server-rendered, so its responses only exist in the HTML. */
    try {
      const res = await fetch(location.href, { credentials: 'include' });
      if (res.status === 429) return ${rateLimited};
      if (res.status === 404 || res.status === 410) return ${notFound};
      const html = res.ok ? await res.text() : '';
      fetchedArticle = readArticle(new DOMParser().parseFromString(html, 'text/html'));
      const bodies = ssr.ssrResponseBodies(html).filter(aboutPost).filter(readable);
      if (bodies.length > 0) return fetchedArticle ? { tweetResponses: bodies, articlePage: fetchedArticle } : { tweetResponses: bodies };
    } catch (e) {}
    const responseDeadline = deadlineIn(8_500);
    while (Date.now() < responseDeadline) {
      if (failure()) return failure();
      if (hooked().length > 0) return await finish(hooked());
      await new Promise(r => setTimeout(r, 250));
    }
    const articleDeadline = deadlineIn(12_000);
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
      const mediaDeadline = deadlineIn(8_000);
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
    if (page) return fetchedArticle ? { ...page, articlePage: fetchedArticle } : page;
    if (fetchedArticle) return { articlePage: fetchedArticle };
    /** Hand back what the hook saw anyway, so the log names the response Pond couldn't read. */
    const seen = hookedBodies();
    return seen.length > 0 ? { tweetResponses: seen } : null;
  })()`;
}
