import { describe, expect, it } from "vitest";
import { createAtlas } from "./atlas";
import type { AtlasSlot } from "./atlas";

const TIERS = [32, 64, 128] as const;

function atlas(maxPages: number, cards = 100_000, idleFrames = 60) {
  return createAtlas({
    cards,
    tiers: TIERS,
    pageSize: 128,
    maxPages,
    idleFrames,
  });
}

function overlaps(a: AtlasSlot, b: AtlasSlot, side: number): boolean {
  return (
    a.page === b.page &&
    a.x < b.x + side &&
    b.x < a.x + side &&
    a.y < b.y + side &&
    b.y < a.y + side
  );
}

describe("Explore atlas", () => {
  it("packs a page into a grid of its tier's slots without overlap", () => {
    const pages = atlas(4);
    /** A 128 px page holds 16 slots of 32 px. */
    const slots = Array.from({ length: 16 }, (_, card) => {
      const placed = pages.place(card, 0, 32, 18, 1);
      expect(placed?.created).toBe(card === 0);
      return placed?.slot;
    }).filter((slot) => slot !== undefined);
    expect(slots).toHaveLength(16);
    expect(new Set(slots.map((slot) => slot.page))).toEqual(new Set([0]));
    for (const [index, slot] of slots.entries()) {
      expect(slot.x % 32).toBe(0);
      expect(slot.y % 32).toBe(0);
      expect(slot.x + 32).toBeLessThanOrEqual(128);
      expect(slot.y + 32).toBeLessThanOrEqual(128);
      for (const other of slots.slice(index + 1)) {
        expect(overlaps(slot, other, 32)).toBe(false);
      }
    }
    /** The 17th opens a second page, and the image keeps its own size inside the slot. */
    const next = pages.place(16, 0, 18, 32, 1);
    expect(next).toEqual({
      slot: { page: 1, index: 0, tier: 0, x: 0, y: 0, width: 18, height: 32 },
      created: true,
    });
    expect(pages.stats.bytes).toBe(17 * 32 * 32 * 4);
  });

  it("keeps each page to one tier", () => {
    const pages = atlas(4);
    const small = pages.place(0, 0, 32, 32, 1);
    const large = pages.place(0, 2, 128, 72, 1);
    expect(small?.slot.page).toBe(0);
    expect(large?.slot.page).toBe(1);
    /** 128 px slots fill a 128 px page with one image. */
    expect(pages.place(1, 2, 128, 128, 1)?.slot.page).toBe(2);
  });

  it("refuses an image larger than its tier", () => {
    expect(() => atlas(1).place(0, 0, 33, 10, 1)).toThrow();
  });

  it("stays inside the page budget by reusing slots not drawn this frame or the last", () => {
    const pages = atlas(1);
    for (let card = 0; card < 16; card++) pages.place(card, 0, 32, 32, 1);
    /** Frame 3: cards 0 to 7 are on screen, the rest scrolled away. */
    for (let card = 0; card < 8; card++) pages.draw(card, 0, 3);
    const placed = pages.place(100, 0, 32, 32, 3);
    expect(placed?.slot.page).toBe(0);
    expect(pages.stats.pages).toBe(1);
    expect(pages.stats.evictions).toBe(1);
    for (let card = 0; card < 8; card++) expect(pages.has(card, 0)).toBe(true);
    expect(pages.has(100, 0)).toBe(true);
    expect(
      Array.from({ length: 8 }, (_, offset) => pages.has(8 + offset, 0)).filter(
        Boolean,
      ),
    ).toHaveLength(7);
  });

  it("turns a texture away when every slot is on screen", () => {
    const pages = atlas(1);
    for (let card = 0; card < 16; card++) pages.place(card, 0, 32, 32, 5);
    expect(pages.place(99, 0, 32, 32, 5)).toBeNull();
    expect(pages.stats.rejected).toBe(1);
    expect(pages.stats.bytes).toBe(16 * 32 * 32 * 4);
  });

  it("hands an idle page to a tier that needs room", () => {
    const pages = atlas(1, 100_000, 30);
    pages.place(0, 0, 32, 32, 1);
    expect(pages.place(1, 1, 64, 64, 10)).toBeNull();
    const stolen = pages.place(1, 1, 64, 64, 40);
    expect(stolen?.slot).toMatchObject({ page: 0, tier: 1 });
    expect(pages.stats.steals).toBe(1);
    expect(pages.has(0, 0)).toBe(false);
    expect(pages.stats.bytes).toBe(64 * 64 * 4);
  });

  it("draws the nearest tier loaded, lower before higher", () => {
    const pages = atlas(4);
    expect(pages.draw(0, 1, 1)).toBeNull();
    pages.place(0, 2, 128, 128, 1);
    expect(pages.draw(0, 1, 2)?.tier).toBe(2);
    pages.place(0, 0, 32, 32, 2);
    expect(pages.draw(0, 1, 3)?.tier).toBe(0);
    pages.place(0, 1, 64, 64, 3);
    expect(pages.draw(0, 1, 4)?.tier).toBe(1);
  });

  it("packs the 80,000 cards a zoomed-out big screen shows into the real budget at the cheapest tier", () => {
    const pages = createAtlas({
      cards: 100_000,
      tiers: [16, 32, 64, 128, 256, 512],
      pageSize: 2048,
      maxPages: 16,
    });
    let refused = 0;
    for (let card = 20_000; card < 100_000; card++) {
      if (!pages.place(card, 0, 16, 12, 1)) refused += 1;
    }
    expect(refused).toBe(0);
    expect(pages.stats.rejected).toBe(0);
    expect(pages.stats.pages).toBe(5);
    expect(pages.stats.bytes).toBe(80_000 * 16 * 16 * 4);
    expect(pages.draw(99_999, 0, 2)).toMatchObject({ tier: 0 });
  });

  it("keeps a pan across 100,000 cards inside the 256 MB budget", () => {
    const budget = 256 * 1024 * 1024;
    const pages = createAtlas({
      cards: 100_000,
      tiers: [16, 32, 64, 128, 256, 512],
      pageSize: 2048,
      maxPages: budget / (2048 * 2048 * 4),
    });
    /** Each frame brings 10,000 new cards into view at the 32 px tier, and the ones behind scroll away. */
    let refused = 0;
    for (let frame = 1; frame <= 10; frame++) {
      for (let card = (frame - 1) * 10_000; card < frame * 10_000; card++) {
        if (!pages.place(card, 1, 32, 32, frame)) refused += 1;
      }
    }
    expect(refused).toBe(0);
    expect(pages.stats.peakBytes).toBeLessThanOrEqual(budget);
    expect(pages.stats.rejected).toBe(0);
    expect(pages.stats.evictions).toBeGreaterThan(0);
    expect(pages.has(99_999, 1)).toBe(true);
    expect(pages.has(0, 1)).toBe(false);
  });

  it("keeps each texture with its card when the cards are renumbered", () => {
    const pages = atlas(4, 4);
    const slots = [0, 1, 2, 3].map((card) => pages.place(card, 0, 32, 32, 1));
    const bytes = pages.stats.bytes;
    /** Card 1 left the map; 2 and 3 moved down a number, and a fourth card arrived as 3. */
    pages.renumber(Int32Array.from([0, -1, 1, 2]), 4);
    expect(pages.draw(0, 0, 2)).toEqual(slots[0]?.slot);
    expect(pages.draw(1, 0, 2)).toEqual(slots[2]?.slot);
    expect(pages.draw(2, 0, 2)).toEqual(slots[3]?.slot);
    expect(pages.has(3, 0)).toBe(false);
    expect(pages.stats.bytes).toBe(bytes - 32 * 32 * 4);
    /** The slot card 1 left goes to the next card that needs one, on the same page. */
    expect(pages.place(3, 0, 32, 32, 2)?.slot).toMatchObject({
      page: slots[1]?.slot.page,
      x: slots[1]?.slot.x,
      y: slots[1]?.slot.y,
    });
  });
});
