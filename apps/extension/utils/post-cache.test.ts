import { describe, expect, it } from "vitest";
import { asText } from "./json";
import { createPostCache, walkRecords } from "./post-cache";

describe("createPostCache", () => {
  it("hands back a post the page received as a Seed", () => {
    const posts = createPostCache("twitter");
    posts.remember("1", { rest_id: "1" }, 1000);

    expect(posts.seedFor("1")).toEqual({
      source: "twitter",
      observedAt: 1000,
      post: { rest_id: "1" },
    });
    expect(posts.seedFor("2")).toBeUndefined();
    expect(posts.seedFor(null)).toBeUndefined();
  });

  it("keeps the newest copy of a post and forgets the oldest past its limit", () => {
    const posts = createPostCache("threads", 2);
    posts.remember("a", { v: 1 }, 1);
    posts.remember("b", { v: 1 }, 2);
    posts.remember("a", { v: 2 }, 3);
    posts.remember("c", { v: 1 }, 4);

    expect(posts.seedFor("b")).toBeUndefined();
    expect(posts.seedFor("a")).toEqual({
      source: "threads",
      observedAt: 3,
      post: { v: 2 },
    });
    expect(posts.seedFor("c")).toBeDefined();
  });
});

describe("walkRecords", () => {
  it("visits nested objects but not under skipped keys", () => {
    const seen: Array<string> = [];
    walkRecords(
      {
        id: "root",
        items: [{ id: "a", inner: { id: "b" } }],
        skip: { id: "c" },
      },
      (node) => {
        const id = asText(node.id);
        if (id) seen.push(id);
      },
      new Set(["skip"]),
    );

    expect(seen).toEqual(["root", "a", "b"]);
  });
});
