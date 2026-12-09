import { describe, expect, it } from "vitest";
import { cornerRadius, TIERS, tierFor } from "./lod";

describe("Explore level of detail", () => {
  it("draws cards under 6 CSS px as colour and nothing else", () => {
    expect(tierFor(5.9, 2)).toBe(-1);
    expect(tierFor(6, 2)).toBe(0);
  });

  it("picks the smallest tier that covers the card in device px", () => {
    expect(tierFor(8, 2)).toBe(0);
    expect(tierFor(16, 2)).toBe(1);
    expect(tierFor(30, 2)).toBe(2);
    expect(tierFor(60, 2)).toBe(3);
    expect(tierFor(120, 2)).toBe(4);
    expect(tierFor(250, 2)).toBe(5);
    expect(tierFor(900, 2)).toBe(5);
    expect(tierFor(120, 1)).toBe(3);
  });

  it("fits every textured card a 6K Retina view can hold in the 256 MB atlas, at any zoom", () => {
    /** A 3008 × 1692 pt view at 2x. Cells are 1.2 times the card's longest side. */
    const width = 3008;
    const height = 1692;
    let worst = 0;
    for (let longest = 6; longest < 800; longest += 0.05) {
      const tier = tierFor(longest, 2);
      const side = TIERS[tier] ?? 0;
      const cells =
        (Math.ceil(width / (1.2 * longest)) + 1) *
        (Math.ceil(height / (1.2 * longest)) + 1);
      worst = Math.max(worst, cells * side * side * 4);
    }
    expect(worst).toBeLessThan(256 * 1024 * 1024);
  });

  it("drops rounded corners on small cards", () => {
    expect(cornerRadius(20, 8)).toBe(0);
    expect(cornerRadius(100, 8)).toBe(5);
    expect(cornerRadius(400, 8)).toBe(8);
  });
});
