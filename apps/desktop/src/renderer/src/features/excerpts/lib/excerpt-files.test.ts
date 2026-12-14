import { describe, expect, it } from "vitest";
import { excerptImageUrl } from "./excerpt-files";

const ID = "01JD0000000000000000000000";

describe("a snapshot image's address", () => {
  it("loads an image from the Excerpt's own folder", () => {
    expect(excerptImageUrl(ID, `${ID}.files/01-chart.png`)).toBe(
      `pond://_excerpts/${ID}.files/01-chart.png`,
    );
  });

  it("refuses anything outside that folder", () => {
    for (const src of [
      "chart.png",
      `${ID}.files/../${ID}.md`,
      `${ID}.files/nested/chart.png`,
      `01JD0000000000000000000001.files/chart.png`,
      "https://example.com/chart.png",
      `${ID}.files/100%_done.png`,
      `${ID}.files/%2E%2E%2F${ID}.md`,
    ]) {
      expect(excerptImageUrl(ID, src)).toBeNull();
    }
  });
});
