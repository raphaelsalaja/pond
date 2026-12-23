import { describe, expect, it } from "vitest";
import type { ListHarvestResult } from "../harvest/list-types";
import {
  harvestEachCollection,
  listEntries,
  ListEntrySchema,
  settleInstagramLikesFailure,
} from "./harvest-list";

const pageError = {
  ok: false,
  reason: "page_error",
  error: "TypeError: Failed to fetch",
} as const;

describe("listEntries", () => {
  const post = {
    sourceId: "DeEvTWUNxvZ",
    url: "https://www.instagram.com/p/DeEvTWUNxvZ/",
    title: "Morning light",
    author: "@maker",
    mediaUrl: "https://scontent.cdninstagram.com/a.jpg",
    mediaUrls: [
      { url: "https://scontent.cdninstagram.com/a.jpg", type: "image" },
    ],
    mediaType: "image",
    meta: {
      authorName: "Maker",
      publishedAt: "2026-12-01T10:00:00.000Z",
      metrics: { likes: 12 },
    },
  };

  it("keeps the whole post an Instagram list returned, and drops the raw fields", () => {
    const [entry] = listEntries("instagram", [ListEntrySchema.parse(post)]);
    expect(entry).not.toHaveProperty("meta");
    expect(entry?.capture).toMatchObject({
      id: "DeEvTWUNxvZ",
      source: "instagram",
      title: "Morning light",
      author: { name: "Maker", handle: "maker" },
      publishedAt: "2026-12-01T10:00:00.000Z",
      metrics: { likes: 12 },
      media: [
        { url: "https://scontent.cdninstagram.com/a.jpg", type: "image" },
      ],
    });
  });

  it("keeps the photo an Unsplash list returned", () => {
    const image = "https://images.unsplash.com/photo-1?ixid=1";
    const row = {
      sourceId: "p_1H2gI1-KA",
      url: "https://unsplash.com/photos/p_1H2gI1-KA",
      page: {
        title: "Two women in oversized shirts",
        author: "@lishakov",
        mediaUrls: [{ url: image, type: "image" }],
        meta: { authorName: "Andrej", publishedAt: "2025-10-24T15:47:41Z" },
      },
    };
    const [entry] = listEntries("unsplash", [ListEntrySchema.parse(row)]);
    expect(entry).not.toHaveProperty("page");
    expect(entry?.capture).toMatchObject({
      id: "p_1H2gI1-KA",
      source: "unsplash",
      title: "Two women in oversized shirts",
      author: { name: "Andrej", handle: "lishakov" },
      publishedAt: "2025-10-24T15:47:41Z",
      media: [{ url: image, type: "image" }],
    });
  });

  it("has no whole post for a link, or for a list that only holds a summary", () => {
    const link = { sourceId: post.sourceId, url: post.url };
    const rows = [ListEntrySchema.parse(link), ListEntrySchema.parse(null)];
    expect(listEntries("instagram", rows)).toEqual([link]);
    const [tiktok] = listEntries("tiktok", [ListEntrySchema.parse(post)]);
    expect(tiktok).not.toHaveProperty("capture");
  });
});

describe("settleInstagramLikesFailure", () => {
  it("keeps the likes read before a page exception", async () => {
    const partial = [
      {
        sourceId: "DeEvTWUNxvZ",
        url: "https://www.instagram.com/p/DeEvTWUNxvZ/",
      },
    ];
    await expect(
      settleInstagramLikesFailure(pageError, async () => partial),
    ).resolves.toEqual({ ok: true, entries: partial, reachedEnd: false });
  });

  it("reports the page exception when nothing was read", async () => {
    await expect(
      settleInstagramLikesFailure(pageError, async () => null),
    ).resolves.toEqual(pageError);
  });

  it("does not recover entries for other failures", async () => {
    const partial = [
      {
        sourceId: "DeEvTWUNxvZ",
        url: "https://www.instagram.com/p/DeEvTWUNxvZ/",
      },
    ];
    await expect(
      settleInstagramLikesFailure(
        { ok: false, reason: "auth_required" },
        async () => partial,
      ),
    ).resolves.toEqual({ ok: false, reason: "auth_required" });
  });
});

describe("harvestEachCollection", () => {
  const collections = ["a", "b", "c"].map((id) => ({ id, name: id }));
  const post = (sourceId: string) => ({
    sourceId,
    url: `https://www.instagram.com/p/${sourceId}/`,
  });
  const read = (id: string): ListHarvestResult => ({
    ok: true,
    entries: [post(id)],
    reachedEnd: true,
  });

  /** Walks the collections with one answer each, and says which were opened and from where. */
  async function walk(
    answers: Partial<Record<string, ListHarvestResult>>,
    resumeCursor?: string,
  ) {
    const opened: Array<[string, string | undefined]> = [];
    const result = await harvestEachCollection(
      "instagram",
      collections,
      resumeCursor,
      async ({ id }, cursor) => {
        opened.push([id, cursor]);
        return answers[id] ?? read(id);
      },
    );
    return {
      opened,
      result,
      ids: result.ok ? result.entries.map((entry) => entry.sourceId) : null,
      place: result.ok ? result.resumeCursor : undefined,
    };
  }

  it("keeps what it read before a rate limit and continues after it", async () => {
    const first = await walk({ b: { ok: false, reason: "rate_limited" } });
    expect(first.ids).toEqual(["a"]);
    expect(first.result).toMatchObject({ reachedEnd: false, limited: true });

    const second = await walk({}, first.place);
    expect(second.opened).toEqual([
      ["b", undefined],
      ["c", undefined],
    ]);
    expect(second.result).toMatchObject({ reachedEnd: true });
    expect(second.place).toBeUndefined();
  });

  it("continues a long collection from the page it stopped at", async () => {
    const first = await walk({
      a: {
        ok: true,
        entries: [post("a")],
        reachedEnd: false,
        resumeCursor: "PAGE9",
      },
    });
    expect(first.ids).toEqual(["a", "b", "c"]);
    expect((await walk({}, first.place)).opened).toEqual([["a", "PAGE9"]]);
  });

  it("reads every collection again once the one it waited on is gone", async () => {
    const gone = { a: { ok: false, reason: "no_match" } } as const;
    const { result, place } = await walk(gone, '[{"id":"a","cursor":"PAGE9"}]');
    expect(result).toMatchObject({ ok: true, entries: [], reachedEnd: false });
    expect(place).toBeUndefined();
  });

  it("reports a rate limit that came before anything was read", async () => {
    const limited = { ok: false, reason: "rate_limited" } as const;
    expect((await walk({ a: limited })).result).toEqual(limited);
  });
});
