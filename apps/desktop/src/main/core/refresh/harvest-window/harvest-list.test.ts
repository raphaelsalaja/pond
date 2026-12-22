import { describe, expect, it } from "vitest";
import type { ListHarvestResult } from "../harvest/list-types";
import {
  harvestEachCollection,
  settleInstagramLikesFailure,
} from "./harvest-list";

const pageError = {
  ok: false,
  reason: "page_error",
  error: "TypeError: Failed to fetch",
} as const;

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
