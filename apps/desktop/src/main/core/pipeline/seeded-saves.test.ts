import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves, tasks } from "@pond/schema/db";
import type { Op, Source } from "@pond/schema/db";
import type { Capture, RawJson } from "@pond/schema/raw";
import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { isHealableSave } from "./healable-saves";
import type { TaskPayload } from "./priority";
import { claimDueTasks } from "./task-queue";
import { harvestExpiredSeed, seedLinksExpired } from "./workers/fetch-blobs";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const HOUR_MS = 60 * 60_000;
const X_POST = "https://x.com/a/status/1";

function captured(
  source: Source,
  id: string,
  extra: Partial<Capture> = {},
  ageMs = 0,
): RawJson {
  return {
    capture: {
      id,
      source,
      url: `https://example.com/${id}`,
      description: "A post",
      media: [{ url: `https://cdn.example.com/${id}.jpg`, type: "image" }],
      ...extra,
    },
    extractorId: `${source}-list-seed`,
    extractedAt: new Date(Date.now() - ageMs).toISOString(),
  };
}

interface Waiting {
  source: Source;
  op?: Op;
  rawJson?: RawJson | null;
  payload?: TaskPayload;
  attempts?: number;
  status?: "pending" | "done";
  /** Queued after everything else. */
  behind?: boolean;
}

async function wait(id: string, input: Waiting): Promise<void> {
  const db = await getDb();
  const { source, op = "harvest_metadata", rawJson = null } = input;
  db.insert(saves)
    .values({
      id,
      source,
      sourceId: id,
      url: `https://example.com/${id}`,
      status: "ingesting",
      rawJson,
    })
    .run();
  db.insert(tasks)
    .values({
      id: `task-${id}`,
      saveId: id,
      source,
      op,
      status: input.status ?? "pending",
      attempts: input.attempts ?? 0,
      payload: input.payload ?? null,
      nextRunAt: new Date(Date.now() - (input.behind ? 1000 : 60_000)),
    })
    .run();
}

async function spendBudget(source: Source): Promise<void> {
  const { $raw } = await getDb();
  $raw
    .prepare(
      `INSERT INTO source_request_ledger (source, requested_at, permits)
      VALUES (?, ?, 5000)`,
    )
    .run(source, Date.now() - HOUR_MS / 2);
}

async function claim(room = Infinity) {
  const claimed = await claimDueTasks({
    owner: "test",
    limit: 10,
    availableInteractive: 0,
    availableBackground: 10,
    availableByOp: { harvest_metadata: 10, capture_tweet: 10 },
    requestRoom: () => room,
  });
  return claimed
    .map((task) => ({ saveId: task.saveId, local: task.local === true }))
    .toSorted((a, b) => a.saveId.localeCompare(b.saveId));
}

describe.skipIf(!nativeSqliteAvailable())("Saves the list already read", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-seeded-saves-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Seeded.pond"));
  });

  afterEach(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("starts a harvest that sends no request while the Source's budget is spent", async () => {
    await spendBudget("instagram");
    await wait("fresh", {
      source: "instagram",
      rawJson: captured("instagram", "fresh"),
    });
    await wait("stale", {
      source: "instagram",
      rawJson: {
        ...captured("instagram", "stale", {}, 25 * HOUR_MS),
        extractorId: "instagram-relay-seed",
      },
    });
    await wait("forced", {
      source: "instagram",
      rawJson: captured("instagram", "forced"),
      payload: { force: true },
    });
    await wait("unread", { source: "instagram" });

    expect(await claim()).toEqual([{ saveId: "fresh", local: true }]);
  });

  it("starts a post card drawn from the capture while the Source's budget is spent", async () => {
    await spendBudget("twitter");
    const card = { source: "twitter", op: "capture_tweet" } as const;
    await wait("drawn", { ...card, rawJson: captured("twitter", "drawn") });
    await wait("retried", {
      ...card,
      rawJson: captured("twitter", "retried"),
      attempts: 1,
    });
    await wait("reply", {
      ...card,
      rawJson: captured("twitter", "reply", {
        replyTo: {
          id: "1",
          source: "twitter",
          url: X_POST,
          media: [],
        },
      }),
    });

    expect(await claim()).toEqual([{ saveId: "drawn", local: true }]);
  });

  it("holds a Source to its share of slots, and only for tasks that ask its site", async () => {
    for (const id of ["a", "b", "c"]) await wait(id, { source: "youtube" });
    for (const id of ["x", "y", "z"]) {
      await wait(id, {
        source: "instagram",
        rawJson: captured("instagram", id),
      });
    }
    expect(await claim(2)).toEqual([
      { saveId: "a", local: false },
      { saveId: "b", local: false },
      { saveId: "x", local: true },
      { saveId: "y", local: true },
      { saveId: "z", local: true },
    ]);
  });

  it("reads past a long run of requests to the tasks behind them that need none", async () => {
    for (let index = 0; index < 70; index += 1) {
      const id = String(index).padStart(3, "0");
      await wait(`post-${id}`, { source: "instagram" });
      await wait(`reply-${id}`, {
        source: "twitter",
        op: "capture_tweet",
        rawJson: captured("twitter", id, {
          replyTo: { id, source: "twitter", url: X_POST, media: [] },
        }),
      });
    }
    await wait("seeded", {
      source: "instagram",
      rawJson: captured("instagram", "seeded"),
      behind: true,
    });
    await wait("drawn", {
      source: "twitter",
      op: "capture_tweet",
      rawJson: captured("twitter", "drawn"),
      behind: true,
    });
    expect(await claim(0)).toEqual([
      { saveId: "drawn", local: true },
      { saveId: "seeded", local: true },
    ]);
  });

  it("keeps a sync's Seeds free of requests however long the queue took to reach them", async () => {
    await spendBudget("instagram");
    for (const [id, extractorId] of [
      ["list", "instagram-list-seed"],
      ["bookmark", "twitter-bookmark-seed"],
      ["saved", "threads-saved-seed"],
      ["relay", "instagram-relay-seed"],
    ] as const) {
      await wait(id, {
        source: "instagram",
        rawJson: {
          ...captured("instagram", id, {}, 72 * HOUR_MS),
          extractorId,
        },
      });
    }
    expect(await claim()).toEqual([
      { saveId: "bookmark", local: true },
      { saveId: "list", local: true },
      { saveId: "saved", local: true },
    ]);
  });

  it("reads the post again when an old Seed lost a link, before yt-dlp would open it", () => {
    const old = captured("instagram", "old", {}, 25 * HOUR_MS);
    const lost = [{}, { miss: "permanent" as const }];
    expect(seedLinksExpired(lost, old)).toBe(true);
    expect(seedLinksExpired([{}], old)).toBe(false);
    expect(seedLinksExpired(lost, captured("instagram", "new"))).toBe(false);
    expect(seedLinksExpired(lost, { ...old, extractorId: "instagram" })).toBe(
      false,
    );
  });

  it("lets a sync seed a Save that still waits for its first harvest", async () => {
    await wait("unread", { source: "instagram" });
    await wait("read", {
      source: "instagram",
      rawJson: captured("instagram", "read"),
    });
    const db = await getDb();
    expect(isHealableSave(db, "unread")).toBe(true);
    expect(isHealableSave(db, "read")).toBe(false);
    await claim();
    expect(isHealableSave(db, "unread")).toBe(false);
  });

  it("reads the post once when a list's media links have expired", async () => {
    const rawJson = captured("instagram", "expired");
    await wait("expired", {
      source: "instagram",
      rawJson,
      status: "done",
      payload: { resumed: true },
    });
    const db = await getDb();
    const harvest = () =>
      db
        .select({ status: tasks.status, payload: tasks.payload })
        .from(tasks)
        .where(
          and(eq(tasks.saveId, "expired"), eq(tasks.op, "harvest_metadata")),
        )
        .get();
    const harvested = { ...rawJson, extractorId: "instagram" };
    expect(
      await harvestExpiredSeed({ id: "expired", rawJson: harvested }),
    ).toBe(false);
    expect(harvest()?.status).toBe("done");
    expect(await harvestExpiredSeed({ id: "expired", rawJson })).toBe(true);
    expect(harvest()).toEqual({
      status: "pending",
      payload: { resumed: true, force: true },
    });
  });
});
