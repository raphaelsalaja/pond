import { runInContext } from "node:vm";
import { isJsonValue } from "@pond/schema/json";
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
    fetch: async () =>
      new Response(page.html ?? "<html></html>", {
        status: page.status ?? 200,
      }),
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

const unreadableHooked = {
  status: 200,
  body: JSON.stringify({
    data: { tweet_detail_v3: { focal: { rest_id: "42" } } },
  }),
};

describe("buildExpression", () => {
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

  it("returns nothing when the response is for another post", () => {
    expect(
      adapt(
        { tweetResponses: [tweetResultByRestId] },
        { ...ctx, sourceId: "7" },
      ),
    ).toBeNull();
  });
});
