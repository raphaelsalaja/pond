import { describe, expect, it } from "vitest";
import type { JsonRecord } from "@/utils/json";
import { createPostCache } from "@/utils/post-cache";
import { rememberTweets } from "./inject";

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
