import { describe, expect, it } from "vitest";
import { createPostCache } from "@/utils/post-cache";
import {
  createRedditSeeds,
  redditPostIdFromUrl,
  rememberRedditPosts,
} from "./posts";

/** A post as Reddit's JSON API returns it, trimmed to a few fields. */
const post = {
  kind: "t3",
  data: {
    id: "1h8xk2q",
    title: "Finished the walnut desk",
    author: "woodgrain",
    permalink: "/r/woodworking/comments/1h8xk2q/finished_the_walnut_desk/",
    url: "https://i.redd.it/desk.jpg",
    created_utc: 1_796_558_400,
  },
};

/** `/comments/<id>.json`: the post's Listing, then its comment Listing. */
const commentsPage = [
  { kind: "Listing", data: { after: null, children: [post] } },
  {
    kind: "Listing",
    data: {
      after: null,
      children: [
        {
          kind: "t1",
          data: {
            id: "m0abc12",
            body: "Lovely grain",
            replies: {
              kind: "Listing",
              data: { children: [{ kind: "t3", data: { id: "nested" } }] },
            },
          },
        },
      ],
    },
  },
];

/** A user's saved listing. */
const listing = {
  kind: "Listing",
  data: {
    after: "t3_1h7zzzz",
    children: [post, { kind: "t3", data: { id: "1h7zzzz", title: "Old" } }],
  },
};

describe("rememberRedditPosts", () => {
  it("keeps each post of a listing or a comments page as Reddit sent it", () => {
    const posts = createPostCache("reddit");
    rememberRedditPosts(JSON.stringify(listing), posts, 1000);
    expect(posts.seedFor("1h8xk2q")).toEqual({
      source: "reddit",
      observedAt: 1000,
      post,
    });
    expect(posts.seedFor("1h7zzzz")).toBeDefined();

    const fromComments = createPostCache("reddit");
    rememberRedditPosts(JSON.stringify(commentsPage), fromComments, 2000);
    expect(fromComments.seedFor("1h8xk2q")).toMatchObject({ post });
    expect(fromComments.seedFor("m0abc12")).toBeUndefined();
    expect(fromComments.seedFor("nested")).toBeUndefined();
  });

  it("ignores bodies without posts and ones that aren't JSON", () => {
    const posts = createPostCache("reddit");
    rememberRedditPosts('{"kind":"t2","data":{"name":"spez"}}', posts);
    rememberRedditPosts('"kind":"t3" <html>', posts);
    rememberRedditPosts(null, posts);
    rememberRedditPosts(
      JSON.stringify({ kind: "t3", data: { id: "../x" } }),
      posts,
    );
    expect(posts.seedFor("spez")).toBeUndefined();
    expect(posts.seedFor("../x")).toBeUndefined();
  });
});

describe("redditPostIdFromUrl", () => {
  it.each([
    ["https://redd.it/1h8xk2q", "1h8xk2q"],
    [
      "https://www.reddit.com/r/woodworking/comments/1h8xk2q/finished/",
      "1h8xk2q",
    ],
    ["https://old.reddit.com/comments/1h8xk2q", "1h8xk2q"],
    ["https://www.reddit.com/r/woodworking/", null],
  ])("%s", (url, id) => {
    expect(redditPostIdFromUrl(url)).toBe(id);
  });
});

describe("createRedditSeeds", () => {
  it("sends a post the page already holds without reading it again", async () => {
    const posts = createPostCache("reddit");
    rememberRedditPosts(JSON.stringify(listing), posts, 1000);
    const reads: Array<string> = [];
    const seedFor = createRedditSeeds(posts, async (id) => {
      reads.push(id);
      return null;
    });
    expect(await seedFor("1h8xk2q")).toMatchObject({ observedAt: 1000, post });
    expect(reads).toEqual([]);
  });

  it("reads a post the page rendered as HTML from Reddit's JSON for it, once", async () => {
    const posts = createPostCache("reddit");
    const reads: Array<string> = [];
    const seedFor = createRedditSeeds(posts, async (id) => {
      reads.push(id);
      return JSON.stringify(commentsPage);
    });
    const [first, second] = await Promise.all([
      seedFor("1h8xk2q"),
      seedFor("1h8xk2q"),
    ]);
    expect(first).toMatchObject({ source: "reddit", post });
    expect(second).toEqual(first);
    expect(reads).toEqual(["1h8xk2q"]);
  });

  it("sends no Seed when the read fails or answers with another post", async () => {
    const posts = createPostCache("reddit");
    const failing = createRedditSeeds(posts, () =>
      Promise.reject(new Error("timeout")),
    );
    expect(await failing("1h8xk2q")).toBeUndefined();
    const other = createRedditSeeds(posts, async () => JSON.stringify(listing));
    expect(await other("zzzzzz")).toBeUndefined();
    const empty = createRedditSeeds(posts, async () => null);
    expect(await empty("1h6yyyy")).toBeUndefined();
  });
});
