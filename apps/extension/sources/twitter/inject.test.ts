/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import type { JsonRecord } from "@/utils/json";
import { createPostCache } from "@/utils/post-cache";
import { TWEET_DETAIL_STREAM } from "./fixtures/tweet-detail-stream";
import {
  extractTweetId,
  isCapturedEndpoint,
  rememberStreamedTweets,
  rememberTweets,
  triggerForUrl,
  watchStreamedScripts,
} from "./inject";

function tweet(id: string, extra: JsonRecord = {}) {
  return {
    __typename: "Tweet",
    rest_id: id,
    core: { user_results: { result: { core: { screen_name: "alice" } } } },
    legacy: { id_str: id, full_text: `post ${id}` },
    ...extra,
  };
}

function timeline(...results: Array<JsonRecord>) {
  return JSON.stringify({
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              type: "TimelineAddEntries",
              entries: results.map((result, index) => ({
                entryId: `tweet-${index}`,
                content: {
                  itemContent: {
                    __typename: "TimelineTweet",
                    tweet_results: { result },
                  },
                },
              })),
            },
          ],
        },
      },
    },
  });
}

describe("rememberTweets", () => {
  it("keeps every tweet a timeline returned, quoted ones too", () => {
    const tweets = createPostCache("twitter");
    const quoted = tweet("2");
    rememberTweets(
      timeline(tweet("1", { quoted_status_result: { result: quoted } })),
      tweets,
      500,
    );

    expect(tweets.seedFor("1")).toMatchObject({
      source: "twitter",
      observedAt: 500,
      post: { rest_id: "1" },
    });
    expect(tweets.seedFor("2")).toMatchObject({ post: quoted });
  });

  it("keeps the visibility wrapper so Pond reads it the way sync does", () => {
    const tweets = createPostCache("twitter");
    const wrapped = {
      __typename: "TweetWithVisibilityResults",
      tweet: {
        rest_id: "3",
        core: { user_results: { result: { core: { screen_name: "bob" } } } },
        legacy: { id_str: "3", full_text: "limited" },
      },
    };
    rememberTweets(timeline(wrapped), tweets);

    expect(tweets.seedFor("3")).toMatchObject({ post: wrapped });
  });

  it("skips stubs and tombstones", () => {
    const tweets = createPostCache("twitter");
    rememberTweets(
      timeline(
        { __typename: "Tweet", rest_id: "4" },
        { __typename: "TweetTombstone", rest_id: "5" },
      ),
      tweets,
    );

    expect(tweets.seedFor("4")).toBeUndefined();
    expect(tweets.seedFor("5")).toBeUndefined();
  });

  it("ignores bodies that aren't JSON", () => {
    const tweets = createPostCache("twitter");
    rememberTweets('<html>"rest_id"</html>', tweets);
    rememberTweets(null, tweets);

    expect(tweets.seedFor("1")).toBeUndefined();
  });
});

describe("rememberStreamedTweets", () => {
  it("keeps the post a directly opened post page streamed in", () => {
    const tweets = createPostCache("twitter");
    rememberStreamedTweets(TWEET_DETAIL_STREAM, tweets, 900);

    expect(tweets.seedFor("20")).toMatchObject({
      source: "twitter",
      observedAt: 900,
      post: {
        __typename: "Tweet",
        rest_id: "20",
        details: { full_text: "just setting up my twttr" },
      },
    });
  });

  it("reads the escapes the stream writes, such as <", () => {
    const tweets = createPostCache("twitter");
    const body = JSON.stringify(
      JSON.stringify({
        data: { tweet: tweet("6", { legacy: { full_text: "a <b> c" } }) },
      }),
    ).replaceAll("<", String.raw`\x3C`);
    rememberStreamedTweets(
      `($R=>$R[1].next({kind:1,result:{kind:"Result.Ok",value:${body}}}))($R["tsr"])`,
      tweets,
    );

    expect(tweets.seedFor("6")).toMatchObject({
      post: { legacy: { full_text: "a <b> c" } },
    });
  });

  it("ignores scripts that hold no answered query", () => {
    const tweets = createPostCache("twitter");
    rememberStreamedTweets('window.x={"rest_id":"7"}', tweets);
    rememberStreamedTweets(
      '$R[1].next({kind:"Result.Ok",value:"not json rest_id"})',
      tweets,
    );

    expect(tweets.seedFor("7")).toBeUndefined();
  });
});

function streamScript(text: string) {
  const script = document.createElement("script");
  script.type = "text/x-recorded";
  script.text = text;
  document.body.append(script);
  script.remove();
}

describe("watchStreamedScripts", () => {
  it("reads scripts as the page streams them in, then stops", async () => {
    const tweets = createPostCache("twitter");
    watchStreamedScripts(tweets, document);

    streamScript(TWEET_DETAIL_STREAM);
    await Promise.resolve();
    expect(tweets.seedFor("20")).toMatchObject({ post: { rest_id: "20" } });

    document.dispatchEvent(new Event("DOMContentLoaded"));
    streamScript(
      TWEET_DETAIL_STREAM.replaceAll(String.raw`\"20\"`, String.raw`\"21\"`),
    );
    await Promise.resolve();
    expect(tweets.seedFor("21")).toBeUndefined();
  });
});

describe("captured requests", () => {
  it.each([
    ["https://api.x.com/graphql/abc-123/BookmarkAdd", "twitter:bookmark"],
    ["https://x.com/i/api/graphql/abc-123/CreateBookmark", "twitter:bookmark"],
    ["https://api.x.com/graphql/abc-123/FavoriteTweet", "twitter:like"],
  ])("reads %s as %s", (url, trigger) => {
    expect(isCapturedEndpoint(url)).toBe(true);
    expect(triggerForUrl(url)).toBe(trigger);
  });

  it.each([
    "https://api.x.com/graphql/abc-123/BookmarkDelete",
    "https://x.com/i/api/graphql/abc-123/DeleteBookmark",
    "https://api.x.com/graphql/abc-123/Bookmarks",
  ])("leaves %s alone", (url) => {
    expect(isCapturedEndpoint(url)).toBe(false);
  });

  it.each([
    ["BookmarkAdd", { tweetId: "101" }, "101"],
    ["CreateBookmark", { tweet_id: "102" }, "102"],
  ])("finds the post a %s body names", (_name, variables, id) => {
    expect(extractTweetId(JSON.stringify({ variables }))).toBe(id);
  });
});
