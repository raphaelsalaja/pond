import { describe, expect, it } from "vitest";
import { postFromNode } from "./inject";

describe("postFromNode", () => {
  it("links a video", () => {
    expect(postFromNode({ id: "1", author: { uniqueId: "maker" } })).toEqual({
      id: "1",
      path: "@maker/video/1",
    });
  });

  it("links a photo post at its own address", () => {
    const photos = { id: "2", path: "@maker/photo/2" };
    expect(
      postFromNode({
        id: "2",
        author: { uniqueId: "maker" },
        imagePost: { images: [] },
      }),
    ).toEqual(photos);
    expect(
      postFromNode({
        aweme_id: "2",
        author: { unique_id: "maker" },
        image_post_info: { images: [] },
      }),
    ).toEqual(photos);
  });

  it("ignores nodes that aren't posts", () => {
    expect(postFromNode({ id: "3", author: "Some Band" })).toBeNull();
  });
});
