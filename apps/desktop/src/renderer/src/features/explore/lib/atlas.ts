/**
 * Slot bookkeeping for the texture atlas, with no GL in it. Each page is a square texture cut into square slots of one
 * tier, so a slot is reused in place and eviction never fragments a page. The page count is the decoded-texture budget.
 *
 * When a tier needs room: a free slot on one of its pages, else a new page while the budget allows, else the first slot
 * the clock hand finds that wasn't drawn this frame or the last, else a whole page of another tier that nothing has drawn
 * for `idleFrames`. Failing all of those, the texture is turned away and the card keeps the tier it has.
 */

export interface AtlasSlot {
  page: number;
  tier: number;
  /** Top-left of the slot in the page, in texels. */
  x: number;
  y: number;
  /** The image inside the slot, at most the tier's side. */
  width: number;
  height: number;
}

export interface AtlasStats {
  pages: number;
  bytes: number;
  peakBytes: number;
  evictions: number;
  steals: number;
  rejected: number;
}

interface Page {
  tier: number;
  perRow: number;
  /** Card key per slot, or -1. */
  keys: Int32Array;
  /** Frame each slot was last drawn or filled. */
  used: Int32Array;
  free: Array<number>;
  hand: number;
}

interface Entry extends AtlasSlot {
  index: number;
}

const TIER_BITS = 8;

export function createAtlas({
  cards,
  tiers,
  pageSize,
  maxPages,
  idleFrames = 60,
}: {
  cards: number;
  tiers: ReadonlyArray<number>;
  pageSize: number;
  maxPages: number;
  idleFrames?: number;
}) {
  const pages: Array<Page> = [];
  const entries = new Map<number, Entry>();
  /** Bit t is set when card has tier t loaded. */
  let loaded = new Uint8Array(cards);
  const stats: AtlasStats = {
    pages: 0,
    bytes: 0,
    peakBytes: 0,
    evictions: 0,
    steals: 0,
    rejected: 0,
  };
  const sideOf = (tier: number) => tiers[tier] ?? 0;
  const slotBytes = (tier: number) => sideOf(tier) ** 2 * 4;

  function slice(page: Page, tier: number): void {
    const perRow = Math.floor(pageSize / sideOf(tier));
    const count = perRow * perRow;
    page.tier = tier;
    page.perRow = perRow;
    page.keys = new Int32Array(count).fill(-1);
    page.used = new Int32Array(count);
    page.free = Array.from({ length: count }, (_, index) => count - 1 - index);
    page.hand = 0;
  }

  function release(page: Page, index: number): void {
    const key = page.keys[index] ?? -1;
    if (key < 0) return;
    entries.delete(key);
    const card = key >> TIER_BITS;
    loaded[card] = (loaded[card] ?? 0) & ~(1 << (key & 0xff));
    page.keys[index] = -1;
    stats.bytes -= slotBytes(page.tier);
    stats.evictions++;
  }

  /** A page and slot index for this tier, and whether the page is new. */
  function room(
    tier: number,
    frame: number,
  ): { page: number; index: number; created: boolean } | null {
    for (const [at, page] of pages.entries()) {
      const index = page.tier === tier ? page.free.pop() : undefined;
      if (index !== undefined) return { page: at, index, created: false };
    }
    if (pages.length < maxPages) {
      const page: Page = {
        tier,
        perRow: 0,
        keys: new Int32Array(0),
        used: new Int32Array(0),
        free: [],
        hand: 0,
      };
      slice(page, tier);
      pages.push(page);
      stats.pages = pages.length;
      const index = page.free.pop() ?? 0;
      return { page: pages.length - 1, index, created: true };
    }
    for (const [at, page] of pages.entries()) {
      if (page.tier !== tier) continue;
      for (let step = 0; step < page.keys.length; step++) {
        const index = page.hand;
        page.hand = (page.hand + 1) % page.keys.length;
        if ((page.used[index] ?? 0) < frame - 1) {
          release(page, index);
          return { page: at, index, created: false };
        }
      }
    }
    let stale = -1;
    let staleUse = frame - idleFrames;
    for (const [at, page] of pages.entries()) {
      if (page.tier === tier) continue;
      let newest = Number.NEGATIVE_INFINITY;
      for (const [index, key] of page.keys.entries()) {
        if (key >= 0) newest = Math.max(newest, page.used[index] ?? 0);
      }
      if (newest < staleUse) {
        staleUse = newest;
        stale = at;
      }
    }
    const page = pages[stale];
    if (!page) return null;
    for (let index = 0; index < page.keys.length; index++) release(page, index);
    slice(page, tier);
    stats.steals++;
    const index = page.free.pop() ?? 0;
    return { page: stale, index, created: false };
  }

  return {
    stats,
    has(card: number, tier: number): boolean {
      return ((loaded[card] ?? 0) & (1 << tier)) !== 0;
    },
    /**
     * The best texture loaded for a card drawn at `tier`: that tier, else the nearest lower one, else the nearest higher
     * one. Marks it drawn this frame, so eviction leaves it alone.
     */
    draw(card: number, tier: number, frame: number): AtlasSlot | null {
      const mask = loaded[card] ?? 0;
      if (mask === 0) return null;
      let found = -1;
      for (let t = tier; t >= 0 && found < 0; t--) {
        if (mask & (1 << t)) found = t;
      }
      for (let t = tier + 1; t < tiers.length && found < 0; t++) {
        if (mask & (1 << t)) found = t;
      }
      const entry =
        found < 0 ? undefined : entries.get((card << TIER_BITS) | found);
      const page = entry && pages[entry.page];
      if (!entry || !page) return null;
      page.used[entry.index] = frame;
      return entry;
    },
    /** Reserves a slot for a decoded image of this size; null when the budget has no room for it this frame. */
    place(
      card: number,
      tier: number,
      width: number,
      height: number,
      frame: number,
    ): { slot: AtlasSlot; created: boolean } | null {
      const side = sideOf(tier);
      if (width > side || height > side) {
        throw new Error(
          `A ${width}×${height} image can't fill a ${side} px slot`,
        );
      }
      const key = (card << TIER_BITS) | tier;
      const existing = entries.get(key);
      if (existing) return { slot: existing, created: false };
      const spot = room(tier, frame);
      const page = spot && pages[spot.page];
      if (!spot || !page) {
        stats.rejected++;
        return null;
      }
      const entry: Entry = {
        page: spot.page,
        index: spot.index,
        tier,
        x: (spot.index % page.perRow) * side,
        y: Math.floor(spot.index / page.perRow) * side,
        width,
        height,
      };
      page.keys[spot.index] = key;
      page.used[spot.index] = frame;
      entries.set(key, entry);
      loaded[card] = (loaded[card] ?? 0) | (1 << tier);
      stats.bytes += slotBytes(tier);
      stats.peakBytes = Math.max(stats.peakBytes, stats.bytes);
      return { slot: entry, created: spot.created };
    },
    /**
     * Renumbers the cards after the map changed under them, keeping every texture where it is: `next[card]` is the
     * card's new number, or -1 for one that left the map, whose slots go free. `cards` is the new card count.
     */
    renumber(next: Int32Array, cards: number): void {
      const kept = [...entries.values()];
      entries.clear();
      loaded = new Uint8Array(cards);
      for (const entry of kept) {
        const page = pages[entry.page];
        const key = page?.keys[entry.index] ?? -1;
        if (!page || key < 0) continue;
        const to = next[key >> TIER_BITS] ?? -1;
        if (to < 0 || to >= cards) {
          page.keys[entry.index] = -1;
          page.free.push(entry.index);
          stats.bytes -= slotBytes(page.tier);
          continue;
        }
        const moved = (to << TIER_BITS) | entry.tier;
        page.keys[entry.index] = moved;
        entries.set(moved, entry);
        loaded[to] = (loaded[to] ?? 0) | (1 << entry.tier);
      }
    },
  };
}

export type Atlas = ReturnType<typeof createAtlas>;
