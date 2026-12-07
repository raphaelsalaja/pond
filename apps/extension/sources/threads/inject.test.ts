import { describe, expect, it } from "vitest";
import type { JsonRecord } from "@/utils/json";
import { createPostCache } from "@/utils/post-cache";
import { POST_PAGE_PAYLOAD } from "./fixtures/post-page-payload";
import { rememberThreadsPosts, seedFromPagePayloads } from "./inject";

const post = {
  code: "ParentCode01",
  caption: { text: "check this out" },
  user: { username: "alice" },
  text_post_app_info: {},
  carousel_media: [
    { code: "Slide01", user: { username: "alice" }, caption: { text: "" } },
  ],
};

describe("rememberThreadsPosts", () => {
  it("keeps the posts a feed response returned", () => {
    const posts = createPostCache("threads");
    rememberThreadsPosts(
      `for (;;);${JSON.stringify({
        data: { feed: { edges: [{ node: { thread_items: [{ post }] } }] } },
      })}`,
      posts,
      700,
    );

    expect(posts.seedFor("ParentCode01")).toEqual({
      source: "threads",
      observedAt: 700,
      post,
    });
  });

  it("leaves carousel items on the post they belong to", () => {
    const posts = createPostCache("threads");
    rememberThreadsPosts(JSON.stringify({ data: { post } }), posts);

    expect(posts.seedFor("Slide01")).toBeUndefined();
  });

  it("skips objects that only share a `code` field", () => {
    const posts = createPostCache("threads");
    rememberThreadsPosts(
      JSON.stringify({ data: { error: { code: "RateLimited" } } }),
      posts,
    );

    expect(posts.seedFor("RateLimited")).toBeUndefined();
  });
});

/** The shape of a Threads first-screen payload: a `data-sjs` script holding Relay's prefetched results. */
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
  it("finds the post a directly opened post page carries", () => {
    expect(
      seedFromPagePayloads([POST_PAGE_PAYLOAD], "DgfgliqGxvH", 800),
    ).toMatchObject({
      source: "threads",
      observedAt: 800,
      post: {
        code: "DgfgliqGxvH",
        user: { username: "zuck" },
        caption: { text: "Big Muse guy 😂" },
      },
    });
  });

  it("finds a post the page received server-rendered", () => {
    const payloads = [
      JSON.stringify({
        require: [["Bootloader", "markComponentsAsImmediate"]],
      }),
      pagePayload({
        feed: { edges: [{ node: { thread_items: [{ post }] } }] },
      }),
    ];

    expect(seedFromPagePayloads(payloads, "ParentCode01", 500)).toEqual({
      source: "threads",
      observedAt: 500,
      post,
    });
  });

  it("finds nothing for a post the page never received", () => {
    const payloads = [pagePayload({ post })];

    expect(seedFromPagePayloads(payloads, "OtherCode99", 500)).toBeUndefined();
    expect(seedFromPagePayloads(payloads, null, 500)).toBeUndefined();
  });

  it("leaves carousel items on the post they belong to", () => {
    expect(
      seedFromPagePayloads([pagePayload({ post })], "Slide01", 500),
    ).toBeUndefined();
  });

  it("skips payloads that aren't JSON", () => {
    expect(
      seedFromPagePayloads(
        ['{"text_post_app_info": ParentCode01'],
        "ParentCode01",
        500,
      ),
    ).toBeUndefined();
  });
});
