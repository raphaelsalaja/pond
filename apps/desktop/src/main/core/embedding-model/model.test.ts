import { describe, expect, it } from "vitest";
import { mediaPrompt, scaledColours } from "./model";

describe("mediaPrompt", () => {
  it("gives each frame its own block with an even share of the pieces", () => {
    expect(mediaPrompt("video", 4, 2)).toBe(
      "<|image><|video|><|video|><image|>".repeat(2),
    );
    expect(mediaPrompt("audio", 1, 1)).toBe("<|audio><|audio|><audio|>");
  });

  it("refuses pieces that don't fill the blocks, which would shift every frame", () => {
    expect(() => mediaPrompt("video", 5, 2)).toThrow("do not fill");
    expect(() => mediaPrompt("image", 0, 1)).toThrow("do not fill");
  });
});

describe("scaledColours", () => {
  it("matches the model's own preprocessing for every colour, frame after frame", () => {
    const pixels = Uint8Array.from({ length: 256 }, (_, value) => value);
    const own = Float32Array.from(pixels).map((value) => value * (1 / 255));
    const frame = { pixels, positions: new BigInt64Array() };
    expect(scaledColours([frame, frame])).toEqual(
      Float32Array.from([...own, ...own]),
    );
  });
});
