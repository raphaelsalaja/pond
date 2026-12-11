import { describe, expect, it } from "vitest";
import { loadSharp } from "./sharp";

describe("loadSharp", () => {
  it("loads libvips once, with the memory limits applied", async () => {
    const [first, second] = await Promise.all([loadSharp(), loadSharp()]);

    expect(second).toBe(first);
    expect(first.cache()).toMatchObject({
      memory: { max: 16 },
      files: { max: 0 },
      items: { max: 50 },
    });
  });
});
