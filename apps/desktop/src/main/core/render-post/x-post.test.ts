import { describe, expect, it } from "vitest";
import { captureToXPost } from "./x-post";

describe("captureToXPost long posts", () => {
  it("cuts the post and its quote so the card keeps a readable shape", () => {
    const long = "paragraph of text ".repeat(300);
    const post = captureToXPost({
      id: "1",
      source: "twitter",
      url: "https://x.com/a/status/1",
      author: { handle: "a", name: "A" },
      description: long,
      media: [],
      quoted: {
        id: "2",
        source: "twitter",
        url: "https://x.com/b/status/2",
        author: { handle: "b", name: "B" },
        description: long,
        media: [],
      },
    });
    expect(post?.text.endsWith("…")).toBe(true);
    expect(post?.text.length).toBeLessThanOrEqual(501);
    expect(post?.quote?.text.endsWith("…")).toBe(true);
  });
});
