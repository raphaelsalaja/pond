import type { ImportCollection } from "@pond/schema/db";
import { describe, expect, it, vi } from "vitest";
import { uncollectedFiling, walkEveryCollection } from "./every-collection";

const DESIGN = { id: "c1", name: "Design" };

describe("walkEveryCollection", () => {
  it("walks every listed collection and keeps names for the Folders", async () => {
    const walked: Array<ReadonlyArray<ImportCollection>> = [];
    const walk = async (collections: ReadonlyArray<ImportCollection>) => {
      walked.push(collections);
      return {
        ok: true as const,
        entries: [{ sourceId: "t1", collectionIds: ["c1"] }],
        reachedEnd: true,
      };
    };
    await expect(
      walkEveryCollection("Folders", {
        list: async () => ({
          ok: true,
          collections: [{ ...DESIGN, itemCount: 4 }],
        }),
        walk,
      }),
    ).resolves.toEqual({
      collections: [DESIGN],
      entries: [{ sourceId: "t1", collectionIds: ["c1"] }],
      gap: null,
      finished: true,
    });
    expect(walked).toEqual([[DESIGN]]);
  });

  it("turns a failed list or walk into a gap note", async () => {
    await expect(
      walkEveryCollection("Folders", {
        list: async () => ({ ok: false, reason: "auth_required" }),
        walk: vi.fn(),
      }),
    ).resolves.toMatchObject({ collections: [], entries: [] });
    const walked = await walkEveryCollection("Folders", {
      list: async () => ({ ok: true, collections: [DESIGN] }),
      walk: async () => ({ ok: false, reason: "rate_limited" }),
    });
    expect(walked.collections).toEqual([]);
    expect(walked.gap).toMatch(/^Folders unavailable/);
  });

  it("skips the walk when there are no collections", async () => {
    const walk = vi.fn();
    await walkEveryCollection("Folders", {
      list: async () => ({ ok: true, collections: [] }),
      walk,
    });
    expect(walk).not.toHaveBeenCalled();
  });
});

describe("uncollectedFiling", () => {
  const finished = { collections: [DESIGN], finished: true };
  const fresh = [
    { sourceId: "t1", listKinds: ["saved" as const] },
    { sourceId: "t2", listKinds: ["liked" as const] },
    { sourceId: "t3", listKinds: ["liked" as const, "saved" as const] },
    { sourceId: "t4" },
  ];

  it("files every save in no collection after reading each collection to its end", () => {
    expect(uncollectedFiling(finished, { readToEnd: true, fresh })).toEqual({
      kind: "library",
    });
  });

  it("files only the run's new saves, not likes, after walks that stopped early", () => {
    expect(uncollectedFiling(finished, { readToEnd: false, fresh })).toEqual({
      kind: "saves",
      sourceIds: ["t1", "t3", "t4"],
    });
    expect(
      uncollectedFiling(finished, { readToEnd: false, fresh: [] }),
    ).toBeNull();
  });

  it("files nothing when a walk failed or there are no collections", () => {
    expect(
      uncollectedFiling(
        { collections: [DESIGN], finished: false },
        { readToEnd: true, fresh },
      ),
    ).toBeNull();
    expect(
      uncollectedFiling(
        { collections: [], finished: true },
        { readToEnd: true, fresh },
      ),
    ).toBeNull();
  });

  it("reports an unfinished walk", async () => {
    const walked = await walkEveryCollection("Folders", {
      list: async () => ({ ok: true, collections: [DESIGN] }),
      walk: async () => ({ ok: true, entries: [], reachedEnd: false }),
    });
    expect(walked.finished).toBe(false);
  });
});
