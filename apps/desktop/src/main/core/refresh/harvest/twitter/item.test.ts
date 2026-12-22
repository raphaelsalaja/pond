import { runInContext } from "node:vm";
import { isJsonValue } from "@pond/schema/json";
import type { JsonObject } from "@pond/schema/json";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { HARVEST_NOT_FOUND, HARVEST_RATE_LIMITED } from "../from-page";
import { adapt, buildExpression } from "./item";

const ctx = {
  source: "twitter" as const,
  url: "https://x.com/i/web/status/42",
  sourceId: "42",
};

const tweetResultByRestId = JSON.stringify({
  data: {
    tweet_result_by_rest_id: {
      rest_id: "42",
      result: {
        __typename: "Tweet",
        rest_id: "42",
        core: {
          user_results: {
            result: {
              __typename: "User",
              avatar: {
                image_url:
                  "https://pbs.twimg.com/profile_images/1/mo_normal.jpg",
              },
              core: { name: "Mo", screen_name: "mo" },
            },
          },
        },
        counts: { favorite_count: 12, retweet_count: 3, reply_count: 1 },
        details: {
          created_at_ms: Date.UTC(2026, 10, 24, 9),
          full_text: "A post from the new client",
        },
        legacy: { entities: {}, lang: "en" },
        media_entities2: [
          {
            type: "photo",
            media_url_https: "https://pbs.twimg.com/media/Pic.jpg",
          },
        ],
        url_entities: [],
      },
    },
  },
});

interface PostPage {
  captures?: Array<{ status: number; body: string }>;
  html?: string;
  status?: number;
  onFetch?: () => void;
}

/** Runs the in-page expression against a post page whose hook and server render are given, with time skipping ahead so its waits end at once. */
async function runOnPostPage(tweetId: string, page: PostPage) {
  const dom = new JSDOM("<!doctype html><body></body>", {
    url: `https://x.com/anyuser/status/${tweetId}`,
    runScripts: "outside-only",
  });
  let now = 0;
  Object.assign(dom.window, {
    __pondTweetCaptures: page.captures ?? [],
    fetch: async () => {
      page.onFetch?.();
      return new Response(page.html ?? "<html></html>", {
        status: page.status ?? 200,
      });
    },
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
  });
  Object.assign(dom.window.Date, { now: () => (now += 1000) });
  const raw: unknown = await runInContext(
    buildExpression(tweetId),
    dom.getInternalVMContext(),
  );
  return isJsonValue(raw) ? raw : null;
}

/** x-web streams each GraphQL result into the post page's HTML as a JS string literal. */
function serverRendered(body: string): string {
  return `<script>({kind:"Result.Ok",value:${JSON.stringify(body)}})</script>`;
}

/** The new client's post with an article attached, and optionally its own text and links. */
function articlePost(
  article: JsonObject,
  post: { text?: string; urls?: Array<JsonObject> } = {},
): string {
  return tweetResultByRestId
    .replace(
      '"__typename":"Tweet"',
      `"__typename":"Tweet","article":${JSON.stringify({ article_results: { result: article } })}`,
    )
    .replace("A post from the new client", post.text ?? "")
    .replace(
      '"url_entities":[]',
      `"url_entities":${JSON.stringify(post.urls ?? [])}`,
    );
}

const unreadableHooked = {
  status: 200,
  body: JSON.stringify({
    data: { tweet_detail_v3: { focal: { rest_id: "42" } } },
  }),
};

describe("buildExpression", () => {
  it("keeps a sharing tweet separate from its linked X article", () => {
    const body = tweetResultByRestId
      .replace(
        '"__typename":"Tweet"',
        '"__typename":"Tweet","article":{"article_results":{"result":{"title":"Architecture article","preview_text":"Article introduction.","cover_media_results":{"result":{"media_info":{"original_img_url":"https://pbs.twimg.com/media/cover.jpg"}}}}}}',
      )
      .replace(
        "A post from the new client",
        "We have been on a mission. https://t.co/example",
      )
      .replace(
        '"url_entities":[]',
        JSON.stringify({
          url_entities: [
            {
              url: "https://t.co/example",
              expanded_url: "https://x.com/i/article/123",
            },
          ],
        }).slice(1, -1),
      );
    const capture = adapt(
      {
        tweetResponses: [body],
        articlePage: {
          title: "Architecture article",
          description: "Article introduction.",
        },
      },
      ctx,
    );
    expect(capture?.title).toContain("We have been on a mission.");
    expect(capture?.description).toContain("We have been on a mission.");
    expect(capture?.card).toMatchObject({
      url: "https://x.com/i/article/123",
      title: "Architecture article",
      description: "Article introduction.",
      imageUrl: "https://pbs.twimg.com/media/cover.jpg",
    });
    expect(capture?.author?.handle).toBe("mo");
    expect(adapt({ tweetResponses: [body] }, ctx)?.card).toMatchObject({
      url: "https://x.com/i/article/123",
      title: "Architecture article",
      description: "Article introduction.",
    });
  });

  it("supplements a hooked article while preserving tweet metadata", async () => {
    const raw = await runOnPostPage("42", {
      captures: [
        {
          status: 200,
          body: tweetResultByRestId.replace(
            '"__typename":"Tweet"',
            '"__typename":"Tweet","article":{"article_results":{"result":{}}}',
          ),
        },
      ],
      html: '<meta name="twitter:creator" content="@alice"><h1 data-article-part="title">Article headline</h1><div data-article-part="body"><p>Article introduction.</p></div>',
    });
    if (!raw) throw new Error("Missing article page");
    expect(adapt(raw, ctx)).toMatchObject({
      title: "A post from the new client",
      description: "A post from the new client",
      card: { title: "Article headline", description: "Article introduction." },
      author: { handle: "mo", name: "Mo" },
      media: [
        { url: "https://pbs.twimg.com/media/Pic.jpg?name=orig", type: "image" },
      ],
      metrics: { likes: 12 },
    });
  });

  it("uses the article page when X supplies no readable tweet", async () => {
    const raw = await runOnPostPage("42", {
      html: '<meta name="twitter:creator" content="@alice"><h1 data-article-part="title">Article headline</h1><div data-article-part="body"><p>Article introduction.</p></div>',
    });
    expect(adapt(raw, ctx)).toMatchObject({
      title: "Article headline",
      description: "Article introduction.",
      author: { handle: "alice" },
      media: [],
    });
  });

  it("doesn't request the page again when X already sent the article's title", async () => {
    const body = articlePost({ title: "Article headline" });
    let requests = 0;
    const raw = await runOnPostPage("42", {
      captures: [{ status: 200, body }],
      onFetch: () => (requests += 1),
    });

    expect(raw).toEqual({ tweetResponses: [body] });
    expect(requests).toBe(0);
  });

  it("doesn't request the page again for a photo post without text", async () => {
    let requests = 0;
    await runOnPostPage("42", {
      captures: [
        {
          status: 200,
          body: tweetResultByRestId.replace("A post from the new client", ""),
        },
      ],
      onFetch: () => (requests += 1),
    });

    expect(requests).toBe(0);
  });

  it("reports X rate limiting the extra article request", async () => {
    const raw = await runOnPostPage("42", {
      captures: [{ status: 200, body: articlePost({}) }],
      status: 429,
    });

    expect(raw).toEqual(HARVEST_RATE_LIMITED);
  });

  it("keeps ordinary hooked posts without using article page metadata", async () => {
    const raw = await runOnPostPage("42", {
      captures: [{ status: 200, body: tweetResultByRestId }],
      html: '<h1 data-article-part="title">Unrelated article</h1>',
    });
    expect(raw).toEqual({ tweetResponses: [tweetResultByRestId] });
  });

  it("reads the server-rendered post when the hook caught a response it can't parse", async () => {
    const raw = await runOnPostPage("42", {
      captures: [unreadableHooked],
      html: serverRendered(tweetResultByRestId),
    });

    expect(raw).toEqual({ tweetResponses: [tweetResultByRestId] });
    expect(adapt(raw, ctx)?.title).toBe("A post from the new client");
  });

  it("reads the older client's TweetResultByRestId from the hook", async () => {
    const legacy = JSON.stringify({
      data: {
        tweetResult: {
          result: {
            __typename: "Tweet",
            rest_id: "42",
            core: {
              user_results: {
                result: { legacy: { screen_name: "mo", name: "Mo" } },
              },
            },
            legacy: { id_str: "42", full_text: "A post from the older client" },
          },
        },
      },
    });

    const raw = await runOnPostPage("42", {
      captures: [{ status: 200, body: legacy }],
    });

    expect(adapt(raw, ctx)).toMatchObject({
      title: "A post from the older client",
      author: { handle: "mo" },
    });
  });

  it("hands back the unreadable response when nothing else reads the post", async () => {
    const raw = await runOnPostPage("42", { captures: [unreadableHooked] });

    expect(raw).toEqual({ tweetResponses: [unreadableHooked.body] });
    expect(adapt(raw, ctx)).toBeNull();
  });

  it("reports X rate limiting the post page", async () => {
    expect(await runOnPostPage("42", { status: 429 })).toEqual(
      HARVEST_RATE_LIMITED,
    );
  });

  it("reports X rate limiting the post's GraphQL request", async () => {
    expect(
      await runOnPostPage("42", { captures: [{ status: 429, body: "" }] }),
    ).toEqual(HARVEST_RATE_LIMITED);
  });

  it("reports X's missing-post response instead of waiting for the post", async () => {
    const dom = new JSDOM("<!doctype html><body></body>", {
      url: "https://x.com/anyuser/status/1",
      runScripts: "outside-only",
    });
    let now = 0;
    Object.assign(dom.window, {
      fetch: async () => new Response("missing", { status: 404 }),
      setTimeout: (fn: () => void) => setTimeout(fn, 0),
    });
    Object.assign(dom.window.Date, {
      now: () => (now += 1000),
    });
    const raw = await runInContext(
      buildExpression("1"),
      dom.getInternalVMContext(),
    );
    expect(raw).toEqual(HARVEST_NOT_FOUND);
  });

  it("reports X's missing GraphQL post response", async () => {
    const dom = new JSDOM("<!doctype html><body></body>", {
      url: "https://x.com/anyuser/status/1",
      runScripts: "outside-only",
    });
    Object.assign(dom.window, {
      __pondTweetCaptures: [{ status: 404, body: "" }],
      fetch: async () => new Response("<html></html>"),
      setTimeout: (fn: () => void) => setTimeout(fn, 0),
    });
    const raw = await runInContext(
      buildExpression("1"),
      dom.getInternalVMContext(),
    );
    expect(raw).toEqual(HARVEST_NOT_FOUND);
  });
});

describe("adapt", () => {
  it("builds the Capture from the post page's GraphQL response", () => {
    const capture = adapt({ tweetResponses: [tweetResultByRestId] }, ctx);

    expect(capture).toMatchObject({
      title: "A post from the new client",
      publishedAt: "2026-11-24T09:00:00.000Z",
      author: {
        handle: "mo",
        name: "Mo",
        avatarUrl: "https://pbs.twimg.com/profile_images/1/mo_400x400.jpg",
      },
      metrics: { likes: 12, retweets: 3, replies: 1 },
      media: [
        {
          type: "image",
          url: "https://pbs.twimg.com/media/Pic.jpg?name=orig",
        },
      ],
    });
  });

  it("keeps the post's own words when its attached article has no link", () => {
    const capture = adapt(
      {
        tweetResponses: [
          articlePost(
            { title: "Article headline", preview_text: "Article preview." },
            { text: "My thoughts on this" },
          ),
        ],
      },
      ctx,
    );

    expect(capture).toMatchObject({
      title: "My thoughts on this",
      description: "My thoughts on this",
      card: { title: "Article headline", description: "Article preview." },
    });
  });

  it("keeps the post's own words when only the page names the article", () => {
    const capture = adapt(
      {
        tweetResponses: [articlePost({}, { text: "My thoughts on this" })],
        articlePage: {
          title: "Article headline",
          description: "Article preview.",
        },
      },
      ctx,
    );

    expect(capture).toMatchObject({
      title: "My thoughts on this",
      description: "My thoughts on this",
      card: { title: "Article headline", description: "Article preview." },
    });
  });

  it("titles a post that is only an article link with the article's title", () => {
    const urls = [
      {
        url: "https://t.co/example",
        expanded_url: "https://x.com/i/article/123",
      },
    ];
    const post = { text: "https://t.co/example", urls };

    expect(
      adapt(
        { tweetResponses: [articlePost({ title: "Article headline" }, post)] },
        ctx,
      )?.title,
    ).toBe("Article headline");
    expect(
      adapt(
        {
          tweetResponses: [articlePost({}, post)],
          articlePage: { title: "Article headline" },
        },
        ctx,
      )?.title,
    ).toBe("Article headline");
  });

  it("returns nothing when the response is for another post", () => {
    expect(
      adapt(
        { tweetResponses: [tweetResultByRestId] },
        { ...ctx, sourceId: "7" },
      ),
    ).toBeNull();
  });
});
