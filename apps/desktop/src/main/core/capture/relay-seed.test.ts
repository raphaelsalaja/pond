import { CaptureSeedSchema } from "@pond/schema/capture";
import type { CaptureSeed } from "@pond/schema/capture";
import { describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { seedFromRelay } from "./relay-seed";

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function tweet(id: string, extra: { text?: string; handle?: string } = {}) {
  return {
    __typename: "Tweet",
    rest_id: id,
    legacy: {
      id_str: id,
      full_text: extra.text ?? "a post worth keeping",
      favorite_count: 3,
      retweet_count: 1,
      reply_count: 0,
      created_at: "Mon Nov 30 11:00:00 +0000 2026",
      extended_entities: {
        media: [
          {
            type: "photo",
            media_url_https: "https://pbs.twimg.com/media/abc.jpg",
            original_info: { width: 1200, height: 800 },
          },
        ],
      },
    },
    core: {
      user_results: {
        result: {
          core: { screen_name: extra.handle ?? "alice", name: "Alice" },
        },
      },
    },
  };
}

const threadsPost = {
  code: "ParentCode01",
  caption: { text: "check this out" },
  like_count: 12,
  taken_at: 1_700_000_100,
  user: { username: "alice", full_name: "Alice" },
  image_versions2: {
    candidates: [
      { url: "https://cdn.example.com/parent.jpg", width: 800, height: 800 },
    ],
  },
  text_post_app_info: { direct_reply_count: 3, repost_count: 2 },
};

function relaySeed(
  source: CaptureSeed["source"],
  post: CaptureSeed["post"],
  observedAt = NOW - 60_000,
): CaptureSeed {
  return { source, observedAt, post };
}

describe("seedFromRelay", () => {
  it("seeds a relayed like with the tweet the timeline already returned", () => {
    const seed = seedFromRelay(
      "https://x.com/i/web/status/111",
      relaySeed("twitter", tweet("111")),
      NOW,
    );

    expect(seed?.rawJson.extractorId).toBe("twitter-relay-seed");
    expect(seed?.rawJson.capture?.author?.handle).toBe("alice");
    expect(seed?.rawJson.capture?.media[0]?.url).toContain(
      "pbs.twimg.com/media/abc",
    );
    expect(seed?.title).toContain("a post worth keeping");
    expect(isFreshHarvest(seed?.rawJson ?? null, NOW)).toBe(true);
  });

  it("counts freshness from when the page saw the post", () => {
    const observedAt = NOW - 2 * 60 * 60 * 1000;
    const seed = seedFromRelay(
      "https://x.com/i/web/status/111",
      relaySeed("twitter", tweet("111"), observedAt),
      NOW,
    );

    expect(seed?.rawJson.extractedAt).toBe(new Date(observedAt).toISOString());
  });

  it("drops a Seed seen too long ago, so the Save harvests", () => {
    expect(
      seedFromRelay(
        "https://x.com/i/web/status/111",
        relaySeed("twitter", tweet("111"), NOW - DAY_MS - 1),
        NOW,
      ),
    ).toBeNull();
  });

  it("never dates a Seed after Pond received it", () => {
    const seed = seedFromRelay(
      "https://x.com/i/web/status/111",
      relaySeed("twitter", tweet("111"), NOW + 60_000),
      NOW,
    );

    expect(seed?.rawJson.extractedAt).toBe(new Date(NOW).toISOString());
  });

  it("drops a Seed for a different post than the one saved", () => {
    expect(
      seedFromRelay(
        "https://x.com/i/web/status/111",
        relaySeed("twitter", tweet("222")),
        NOW,
      ),
    ).toBeNull();
  });

  it("drops a Seed whose Source isn't the saved URL's", () => {
    expect(
      seedFromRelay(
        "https://x.com/i/web/status/111",
        relaySeed("threads", threadsPost),
        NOW,
      ),
    ).toBeNull();
  });

  it("drops a post the page trimmed to nothing", () => {
    const empty = {
      __typename: "Tweet",
      rest_id: "111",
      legacy: { id_str: "111", full_text: "" },
      core: { user_results: { result: { core: { screen_name: "alice" } } } },
    };

    expect(
      seedFromRelay(
        "https://x.com/i/web/status/111",
        relaySeed("twitter", empty),
        NOW,
      ),
    ).toBeNull();
  });

  it("drops a tombstone", () => {
    expect(
      seedFromRelay(
        "https://x.com/i/web/status/111",
        relaySeed("twitter", { __typename: "TweetTombstone" }),
        NOW,
      ),
    ).toBeNull();
  });

  it("seeds a like on a post x.com rendered server-side", () => {
    /** The focal tweet of x.com/jack/status/20 as the page streams it, recorded 2026-12-07 and trimmed. */
    const streamed = {
      __typename: "Tweet",
      rest_id: "20",
      core: {
        user_results: {
          result: {
            __typename: "User",
            avatar: {
              image_url:
                "https://pbs.twimg.com/profile_images/1661201415899951105/azNjKOSH_normal.jpg",
            },
            core: { name: "jack", screen_name: "jack" },
            rest_id: "12",
          },
        },
      },
      counts: {
        bookmark_count: 25_501,
        favorite_count: 325_105,
        quote_count: 8088,
        reply_count: 19_255,
        retweet_count: 126_130,
      },
      details: {
        created_at_ms: 1_142_974_214_000,
        display_text_range: [0, 24],
        full_text: "just setting up my twttr",
      },
      legacy: { conversation_id_str: "20", entities: {}, lang: "en" },
      media_entities2: [],
      url_entities: [],
    };
    const seed = seedFromRelay(
      "https://x.com/i/web/status/20",
      relaySeed("twitter", streamed),
      NOW,
    );

    expect(seed?.rawJson.extractorId).toBe("twitter-relay-seed");
    expect(seed?.rawJson.capture?.author?.handle).toBe("jack");
    expect(seed?.title).toContain("just setting up my twttr");
  });

  it("seeds a relayed Threads save with the post from the feed", () => {
    const seed = seedFromRelay(
      "https://www.threads.com/t/ParentCode01",
      relaySeed("threads", threadsPost),
      NOW,
    );

    expect(seed?.rawJson.extractorId).toBe("threads-relay-seed");
    expect(seed?.rawJson.capture?.author?.handle).toBe("alice");
    expect(seed?.mediaUrl).toBe("https://cdn.example.com/parent.jpg");
  });
});

describe("CaptureSeedSchema", () => {
  it("refuses a Seed larger than the Native host allows", () => {
    const huge = tweet("111", { text: "x".repeat(300_000) });

    expect(
      CaptureSeedSchema.safeParse(relaySeed("twitter", huge)).success,
    ).toBe(false);
  });
});
