import { describe, expect, it } from "vitest";
import { createPostCache } from "@/utils/post-cache";
import { rememberThreadsPosts } from "./inject";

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
