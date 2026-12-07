import { describe, expect, it } from "vitest";
import { createPostCache } from "@/utils/post-cache";
import { rememberSubstackPosts, seedFromPreloads } from "./posts";

/** A post as Substack's API returns it, trimmed to a few fields plus some Pond drops. */
const post = {
  id: 151_234_567,
  publication_id: 10_845,
  slug: "how-to-price",
  title: "How to price your product",
  subtitle: "A field guide from 40 founders",
  post_date: "2026-12-05T13:02:11.512Z",
  audience: "everyone",
  cover_image: "https://substack-post-media.s3.amazonaws.com/cover.png",
  truncated_body_text: "Pricing is the lever most teams pull last.",
  reaction_count: 812,
  publishedBylines: [{ id: 1234, name: "Lenny Rachitsky", handle: "lenny" }],
  postTags: [{ id: "t1", name: "Pricing" }],
  podcastFields: { duration: null },
};

const publication = {
  id: 10_845,
  name: "Lenny's Newsletter",
  subdomain: "lenny",
  custom_domain: "www.lennysnewsletter.com",
  hero_text: "A weekly advice column",
};

const kept = {
  post: {
    id: 151_234_567,
    slug: "how-to-price",
    title: "How to price your product",
    subtitle: "A field guide from 40 founders",
    post_date: "2026-12-05T13:02:11.512Z",
    cover_image: "https://substack-post-media.s3.amazonaws.com/cover.png",
    audience: "everyone",
    truncated_body_text: "Pricing is the lever most teams pull last.",
    publication_id: 10_845,
    reaction_count: 812,
    publishedBylines: [{ id: 1234, name: "Lenny Rachitsky", handle: "lenny" }],
  },
  publication: {
    id: 10_845,
    name: "Lenny's Newsletter",
    subdomain: "lenny",
    custom_domain: "www.lennysnewsletter.com",
  },
};

describe("rememberSubstackPosts", () => {
  it("keeps the posts the reader feed returned, with their publication", () => {
    const posts = createPostCache("substack");
    const feed = {
      items: [
        { entity_key: "p-151234567", type: "post", post, publication },
        { entity_key: "c-1", type: "comment", comment: { id: 1, body: "hi" } },
      ],
      nextCursor: "abc",
    };
    rememberSubstackPosts(JSON.stringify(feed), posts, 700);

    expect(posts.seedFor("151234567")).toEqual({
      source: "substack",
      observedAt: 700,
      post: kept,
    });
  });

  it("pairs an inbox's posts with the publications listed beside them", () => {
    const posts = createPostCache("substack");
    const inbox = { posts: [post], publications: [publication], more: false };
    rememberSubstackPosts(JSON.stringify(inbox), posts, 700);

    expect(posts.seedFor("151234567")).toEqual({
      source: "substack",
      observedAt: 700,
      post: kept,
    });
  });

  it("keeps a post whose publication the response left out", () => {
    const posts = createPostCache("substack");
    rememberSubstackPosts(JSON.stringify({ post }), posts, 700);

    expect(posts.seedFor("151234567")).toEqual({
      source: "substack",
      observedAt: 700,
      post: { post: kept.post, publication: null },
    });
  });

  it("ignores bodies without a post, and ones that aren't JSON", () => {
    const posts = createPostCache("substack");
    rememberSubstackPosts('{"user":{"id":1}}', posts);
    rememberSubstackPosts('"post_date" but not json', posts);
    rememberSubstackPosts(null, posts);

    expect(posts.seedFor("1")).toBeUndefined();
    expect(posts.seedFor("151234567")).toBeUndefined();
  });
});

describe("seedFromPreloads", () => {
  it("reads the post a publication page rendered", () => {
    expect(
      seedFromPreloads({ post, pub: publication }, "151234567", 500),
    ).toEqual({ source: "substack", observedAt: 500, post: kept });
  });

  it("reads nothing for another post, or a page without one", () => {
    expect(seedFromPreloads({ post, pub: publication }, "9", 500)).toBe(
      undefined,
    );
    expect(seedFromPreloads({ pub: publication }, "151234567", 500)).toBe(
      undefined,
    );
    expect(seedFromPreloads(undefined, "151234567", 500)).toBeUndefined();
  });
});
