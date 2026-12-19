import { describe, expect, it } from "vitest";
import { twitterArticleId } from "./twitter-article-url";

describe("twitterArticleId", () => {
  it.each([
    "https://x.com/i/article/123",
    "https://twitter.com/alice/article/123?ref=share",
    "https://www.x.com/alice/article/123/",
  ])("reads the article ID from %s", (url) => {
    expect(twitterArticleId(url)).toBe("123");
  });

  it.each([
    "https://x.com.evil.example/i/article/123",
    "https://x.com/alice/status/123",
    "ftp://x.com/i/article/123",
    "not a URL",
  ])("rejects %s", (url) => {
    expect(twitterArticleId(url)).toBeUndefined();
  });
});
