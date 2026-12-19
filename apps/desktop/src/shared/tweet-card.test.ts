import { describe, expect, it } from "vitest";
import { buildTweetCardData, clampPostText } from "./tweet-card";

describe("buildTweetCardData", () => {
  it("hides the article URL in the tweet while keeping its card and cover", () => {
    const data = buildTweetCardData({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      description: "My commentary https://x.com/b/article/123",
      media: [],
      card: {
        url: "https://x.com/i/article/123",
        title: "Headline",
        imageUrl: "https://example.com/cover.jpg",
      },
    });
    expect(data?.text).toBe("My commentary");
    expect(data?.card).toMatchObject({
      title: "Headline",
      imageUrl: "https://example.com/cover.jpg",
    });
  });

  it("drops blob: video posters so the native card does not paint a dead tile", () => {
    const data = buildTweetCardData({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      media: [
        {
          url: "blob:https://x.com/poster",
          type: "video",
          posterUrl: "blob:https://x.com/poster",
          durationSec: 10,
          width: 1280,
          height: 720,
        },
      ],
    });
    expect(data?.media).toEqual([
      {
        url: "blob:https://x.com/poster",
        type: "video",
        durationSec: 10,
        width: 1280,
        height: 720,
      },
    ]);
  });

  it("drops t.co wrappers from tweet text", () => {
    const data = buildTweetCardData({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      description:
        "As a developer with OCPD, this really pisses me off. https://t.co/8BzuJIWrdT",
      media: [],
    });
    expect(data?.text).toBe(
      "As a developer with OCPD, this really pisses me off.",
    );
  });

  it("omits tweet text that is only a t.co wrapper", () => {
    const data = buildTweetCardData({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      description: "https://t.co/8BzuJIWrdT",
      media: [],
      card: { url: "https://example.com/article", title: "Article" },
    });
    expect(data?.text).toBeUndefined();
    expect(data?.card?.title).toBe("Article");
  });

  it("drops t.co wrappers from quoted tweet text", () => {
    const data = buildTweetCardData({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      description: "quoting this",
      media: [],
      quoted: {
        id: "2",
        source: "twitter",
        url: "https://x.com/b/status/2",
        description: "original thought https://t.co/abcDEF",
        media: [],
      },
    });
    expect(data?.quoted?.text).toBe("original thought");
  });

  it("keeps the parent post on a reply card", () => {
    const data = buildTweetCardData({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      description: "this reply",
      isReply: true,
      replyingTo: "bob",
      media: [],
      replyTo: {
        id: "2",
        source: "twitter",
        url: "https://x.com/bob/status/2",
        description: "the original point",
        author: { handle: "bob", name: "Bob" },
        media: [],
      },
    });
    expect(data?.isReply).toBe(true);
    expect(data?.replyTo?.text).toBe("the original point");
    expect(data?.replyTo?.author.handle).toBe("bob");
  });

  it("drops a parent post that has nothing to show", () => {
    const data = buildTweetCardData({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      description: "this reply",
      isReply: true,
      replyingTo: "bob",
      media: [],
      replyTo: {
        id: "2",
        source: "twitter",
        url: "https://x.com/bob/status/2",
        media: [],
      },
    });
    expect(data?.replyTo).toBeUndefined();
    expect(data?.replyingTo).toBe("bob");
  });

  it("keeps http video posters", () => {
    const data = buildTweetCardData({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      media: [
        {
          url: "https://video.twimg.com/clip.mp4",
          type: "video",
          posterUrl: "https://pbs.twimg.com/thumb.jpg",
        },
      ],
    });
    expect(data?.media?.[0]).toMatchObject({
      type: "video",
      posterUrl: "https://pbs.twimg.com/thumb.jpg",
    });
  });
});

describe("clampPostText", () => {
  it("leaves a post within the limits untouched", () => {
    const text = "a ".repeat(250).trim();
    expect(clampPostText(text)).toBe(text);
  });

  it("cuts a long post at a word boundary behind an ellipsis", () => {
    const text = "lorem ipsum ".repeat(200);
    const out = clampPostText(text);
    expect(out.endsWith("ipsum\u2026") || out.endsWith("lorem\u2026")).toBe(
      true,
    );
    expect(out.length).toBeLessThanOrEqual(501);
  });

  it("cuts a post with many short lines", () => {
    const text = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n");
    const out = clampPostText(text);
    expect(out.split("\n")).toHaveLength(20);
    expect(out.endsWith("line 19\u2026")).toBe(true);
  });

  it("never splits an emoji", () => {
    const text = "\u{1F469}\u200D\u{1F4BB}".repeat(600);
    const out = clampPostText(text);
    expect(out).toBe(`${"\u{1F469}\u200D\u{1F4BB}".repeat(500)}\u2026`);
  });
});

describe("buildTweetCardData long posts", () => {
  it("clamps the post and its quote but keeps media", () => {
    const long = "word ".repeat(400);
    const data = buildTweetCardData({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      description: long,
      media: [
        {
          url: "https://pbs.twimg.com/media/a.jpg",
          type: "image",
          width: 600,
          height: 4000,
        },
      ],
      quoted: {
        id: "2",
        source: "twitter",
        url: "https://x.com/b/status/2",
        description: long,
        media: [],
      },
    });
    expect(data?.text?.endsWith("\u2026")).toBe(true);
    expect(data?.text?.length).toBeLessThanOrEqual(501);
    expect(data?.quoted?.text?.endsWith("\u2026")).toBe(true);
    expect(data?.media).toEqual([
      {
        url: "https://pbs.twimg.com/media/a.jpg",
        type: "image",
        width: 600,
        height: 4000,
      },
    ]);
  });
});
