import { describe, expect, it } from "vitest";
import type { JsonRecord } from "@/utils/json";
import { createPostCache } from "@/utils/post-cache";
import { rememberInstagramPosts, seedFromPagePayloads } from "./posts";

/** A carousel as Instagram's web API returns it, trimmed to a few fields. */
const post = {
  pk: "3771234567890123456",
  code: "DRkq3xYjX9a",
  media_type: 8,
  taken_at: 1_796_558_400,
  caption: { text: "Studio light, late afternoon" },
  user: { pk: "1234567", username: "studio.alice" },
  image_versions2: {
    candidates: [{ url: "https://cdn.example/cover.jpg", width: 640 }],
  },
  carousel_media: [
    {
      pk: "3771234567890000001",
      code: "DRkq3xYjX9b",
      media_type: 1,
      user: { username: "studio.alice" },
      image_versions2: {
        candidates: [{ url: "https://cdn.example/one.jpg", width: 1080 }],
      },
    },
  ],
};

/** The home feed's GraphQL page. */
const feedResponse = {
  data: {
    xdt_api__v1__feed__timeline__connection: {
      edges: [
        { node: { media: post, explore_story: null } },
        { node: { media: null, end_of_feed_demarcator: { id: "x" } } },
      ],
      page_info: { end_cursor: "QVFE", has_next_page: true },
    },
  },
  extensions: { is_final: true },
};

describe("rememberInstagramPosts", () => {
  it("keeps the posts a feed page returned", () => {
    const posts = createPostCache("instagram");
    rememberInstagramPosts(JSON.stringify(feedResponse), posts, 700);

    expect(posts.seedFor("DRkq3xYjX9a")).toEqual({
      source: "instagram",
      observedAt: 700,
      post,
    });
  });

  it("keeps the post a REST media info read returned", () => {
    const posts = createPostCache("instagram");
    rememberInstagramPosts(
      JSON.stringify({ items: [post], num_results: 1, status: "ok" }),
      posts,
      700,
    );

    expect(posts.seedFor("DRkq3xYjX9a")).toBeDefined();
  });

  it("leaves carousel slides on the post they belong to", () => {
    const posts = createPostCache("instagram");
    rememberInstagramPosts(JSON.stringify(feedResponse), posts);

    expect(posts.seedFor("DRkq3xYjX9b")).toBeUndefined();
  });

  it("skips objects that only share a `code` field", () => {
    const posts = createPostCache("instagram");
    rememberInstagramPosts(
      JSON.stringify({
        data: { error: { code: "RateLimited", image_versions2: {} } },
      }),
      posts,
    );

    expect(posts.seedFor("RateLimited")).toBeUndefined();
  });
});

/** A post page's first screen: a `data-sjs` script holding Relay's prefetched results. */
function pagePayload(data: JsonRecord): string {
  return JSON.stringify({
    require: [
      [
        "ScheduledServerJS",
        "handle",
        null,
        [
          {
            __bbox: {
              require: [
                [
                  "RelayPrefetchedStreamCache",
                  "next",
                  [],
                  ["key", { __bbox: { result: { data } } }],
                ],
              ],
            },
          },
        ],
      ],
    ],
  });
}

describe("seedFromPagePayloads", () => {
  it("finds a post the page received server-rendered", () => {
    const payloads = [
      JSON.stringify({
        require: [["Bootloader", "markComponentsAsImmediate"]],
      }),
      pagePayload({
        xdt_api__v1__media__shortcode__web_info: { items: [post] },
      }),
    ];

    expect(seedFromPagePayloads(payloads, "DRkq3xYjX9a", 500)).toEqual({
      source: "instagram",
      observedAt: 500,
      post,
    });
  });

  it("finds nothing for a post the page never received", () => {
    const payloads = [
      pagePayload({
        xdt_api__v1__media__shortcode__web_info: { items: [post] },
      }),
    ];

    expect(seedFromPagePayloads(payloads, "OtherCode99", 500)).toBeUndefined();
    expect(seedFromPagePayloads(payloads, "DRkq3xYjX9b", 500)).toBeUndefined();
    expect(seedFromPagePayloads(payloads, null, 500)).toBeUndefined();
  });
});
