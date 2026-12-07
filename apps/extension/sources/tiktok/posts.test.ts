import { describe, expect, it } from "vitest";
import { createPostCache } from "@/utils/post-cache";
import { rememberTiktokPosts, seedFromPagePayloads } from "./posts";

const ID = "7441234567890123456";

/** A video as TikTok's web API returns it, trimmed to a few fields. */
const post = {
  id: ID,
  desc: "Morning light on the pond",
  createTime: 1_796_558_400,
  author: { id: "6812345678901234567", uniqueId: "pond.maker" },
  video: {
    cover: "https://p16-sign.tiktokcdn-us.com/cover.jpeg",
    playAddr: "https://v16-webapp-prime.tiktok.com/video/play.mp4",
  },
  music: { id: "7441", title: "original sound - pond.maker" },
};

/** A For You page from `/api/recommend/item_list/`. */
const feedResponse = {
  statusCode: 0,
  itemList: [post],
  hasMore: true,
  log_pb: { impr_id: "2026120712" },
};

describe("rememberTiktokPosts", () => {
  it("keeps the posts a feed page returned", () => {
    const posts = createPostCache("tiktok");
    rememberTiktokPosts(JSON.stringify(feedResponse), posts, 700);

    expect(posts.seedFor(ID)).toEqual({
      source: "tiktok",
      observedAt: 700,
      post,
    });
  });

  it("keeps the post a detail read returned", () => {
    const posts = createPostCache("tiktok");
    rememberTiktokPosts(
      JSON.stringify({ statusCode: 0, itemInfo: { itemStruct: post } }),
      posts,
      700,
    );

    expect(posts.seedFor(ID)).toBeDefined();
  });

  it("skips the author and music, which carry ids of their own", () => {
    const posts = createPostCache("tiktok");
    rememberTiktokPosts(JSON.stringify(feedResponse), posts);

    expect(posts.seedFor("6812345678901234567")).toBeUndefined();
    expect(posts.seedFor("7441")).toBeUndefined();
  });

  it("skips a body that isn't JSON", () => {
    const posts = createPostCache("tiktok");
    rememberTiktokPosts('{"uniqueId": ', posts);
    rememberTiktokPosts(null, posts);

    expect(posts.seedFor(ID)).toBeUndefined();
  });
});

/** A video page's `__UNIVERSAL_DATA_FOR_REHYDRATION__` script. */
const hydration = JSON.stringify({
  __DEFAULT_SCOPE__: {
    "webapp.app-context": { language: "en" },
    "webapp.video-detail": { itemInfo: { itemStruct: post } },
  },
});

describe("seedFromPagePayloads", () => {
  it("finds a post the page received server-rendered", () => {
    expect(seedFromPagePayloads(["", hydration], ID, 500)).toEqual({
      source: "tiktok",
      observedAt: 500,
      post,
    });
  });

  it("finds nothing for a post the page never received", () => {
    expect(
      seedFromPagePayloads([hydration], "7449999999999999999", 500),
    ).toBeUndefined();
    expect(seedFromPagePayloads([hydration], null, 500)).toBeUndefined();
  });
});
