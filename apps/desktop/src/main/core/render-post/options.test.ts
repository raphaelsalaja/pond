import { describe, expect, it } from "vitest";
import { POST_WIDTH, postRenderOptions } from "./options";

describe("postRenderOptions", () => {
  it("draws Threads at X's width, so their cards come out the same size", () => {
    for (const theme of ["light", "dark"] as const) {
      const x = postRenderOptions("twitter", theme);
      const threads = postRenderOptions("threads", theme);
      const bluesky = postRenderOptions("bluesky", theme);
      expect(threads.width).toBe(x.width);
      expect(bluesky.width).toBe(x.width);
      expect(threads.dpr).toBe(x.dpr);
    }
    expect(POST_WIDTH).toBe(550);
  });

  it("asks only X for the post page surface", () => {
    expect(postRenderOptions("twitter", "dark")).toEqual({
      theme: "dark",
      width: 550,
      dpr: 2,
      surface: "web-detail",
    });
    expect(postRenderOptions("threads", "light")).toEqual({
      theme: "light",
      width: 550,
      dpr: 2,
    });
  });
});
