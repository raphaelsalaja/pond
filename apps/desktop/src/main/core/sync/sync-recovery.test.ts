import { CANCEL_REASON, deletedSourceIds, saves, tasks } from "@pond/schema/db";
import type { Op, SaveStatus, TaskStatus } from "@pond/schema/db";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { wrapSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { rememberDeletedSource } from "../deleted-sources";
import { isHealableSave } from "../pipeline/healable-saves";
import {
  forgetRevivedDeletions,
  loadListRecovery,
  loadSyncRecovery,
  pickRecovery,
} from "./sync-recovery";

function nativeSqliteAvailable(): boolean {
  try {
    const probe = new Database(":memory:");
    probe.close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const databases: Array<Database.Database> = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function library() {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  initializePondSchema(sqlite, () => false);
  const db = wrapSqlite(sqlite);
  let taskId = 0;
  return {
    db,
    save(
      sourceId: string,
      status: SaveStatus,
      opts: {
        tasks?: ReadonlyArray<{
          status: TaskStatus;
          attempts: number;
          op?: Op;
          lastError?: string;
        }>;
        trashed?: boolean;
        source?: "twitter" | "threads" | "instagram";
      } = {},
    ) {
      const source = opts.source ?? "twitter";
      db.insert(saves)
        .values({
          id: `${source}-${sourceId}`,
          source,
          sourceId,
          url: `https://x.com/a/status/${sourceId}`,
          status,
          deletedAt: opts.trashed ? new Date(1) : null,
        })
        .run();
      for (const task of opts.tasks ?? []) {
        taskId += 1;
        db.insert(tasks)
          .values({
            id: `task-${taskId}`,
            saveId: `${source}-${sourceId}`,
            source,
            op: task.op ?? (taskId % 2 === 0 ? "fetch_blobs" : "capture_tweet"),
            status: task.status,
            attempts: task.attempts,
            lastError:
              task.lastError ?? (task.attempts > 0 ? "no tweet data" : null),
          })
          .run();
      }
    },
    tombstones() {
      return db
        .select({
          sourceId: deletedSourceIds.sourceId,
          incomplete: deletedSourceIds.incomplete,
        })
        .from(deletedSourceIds)
        .all();
    },
  };
}

function deleted(status: SaveStatus) {
  return { source: "twitter" as const, sourceId: "100", status, rawJson: null };
}

describe.skipIf(!nativeSqliteAvailable())("seeded sync recovery", () => {
  it("heals failed Saves and Saves still retrying a failed task", () => {
    const lib = library();
    lib.save("failed", "failed");
    lib.save("retrying", "ingesting", {
      tasks: [
        { status: "deferred", attempts: 2 },
        { status: "pending", attempts: 0 },
      ],
    });
    lib.save("gave-up", "ingesting", {
      tasks: [{ status: "dead", attempts: 5 }],
    });
    lib.save("healthy", "ingesting", {
      tasks: [{ status: "pending", attempts: 0 }],
    });
    lib.save("working", "ingesting", {
      tasks: [
        { status: "pending", attempts: 1 },
        { status: "running", attempts: 0 },
      ],
    });
    lib.save("complete", "complete", {
      tasks: [{ status: "done", attempts: 1 }],
    });
    lib.save("trashed", "failed", { trashed: true });
    lib.save("elsewhere", "failed", { source: "threads" });

    expect(loadSyncRecovery(lib.db, "twitter").healable).toEqual(
      new Set(["failed", "retrying", "gave-up"]),
    );
    expect(isHealableSave(lib.db, "twitter-retrying")).toBe(true);
    expect(isHealableSave(lib.db, "twitter-healthy")).toBe(false);
    expect(isHealableSave(lib.db, "twitter-working")).toBe(false);
    expect(isHealableSave(lib.db, "twitter-trashed")).toBe(false);
  });

  it("heals waiting and failed Saves from a list, but not posts someone deleted or canceled while they waited", () => {
    const lib = library();
    const source = "instagram" as const;
    lib.save("waiting", "ingesting", {
      source,
      tasks: [{ op: "harvest_metadata", status: "deferred", attempts: 0 }],
    });
    lib.save("failed", "failed", {
      source,
      tasks: [{ op: "harvest_metadata", status: "dead", attempts: 5 }],
    });
    lib.save("canceled", "failed", {
      source,
      tasks: [
        {
          op: "harvest_metadata",
          status: "cancelled",
          attempts: 0,
          lastError: CANCEL_REASON,
        },
      ],
    });
    lib.save("trashed", "ingesting", {
      source,
      trashed: true,
      tasks: [{ op: "harvest_metadata", status: "pending", attempts: 0 }],
    });
    rememberDeletedSource(lib.db, {
      source,
      sourceId: "deleted",
      status: "ingesting",
      rawJson: null,
    });

    expect(loadSyncRecovery(lib.db, source).revivable).toEqual(
      new Set(["deleted"]),
    );
    expect(loadListRecovery(lib.db, source)).toEqual({
      healable: new Set(["waiting", "failed"]),
      revivable: new Set(),
    });
  });

  it("keeps a tombstone incomplete only while every deletion was of a Save without a Capture", () => {
    const lib = library();

    rememberDeletedSource(lib.db, deleted("failed"));
    expect(lib.tombstones()).toEqual([{ sourceId: "100", incomplete: true }]);
    rememberDeletedSource(lib.db, deleted("complete"));
    expect(lib.tombstones()).toEqual([{ sourceId: "100", incomplete: false }]);
    rememberDeletedSource(lib.db, deleted("ingesting"));
    expect(lib.tombstones()).toEqual([{ sourceId: "100", incomplete: false }]);
  });

  it("revives posts deleted before their Save held a Capture, then forgets their tombstones", () => {
    const lib = library();
    for (const [sourceId, status] of [
      ["dead", "failed"],
      ["stuck", "ingesting"],
      ["rejected", "complete"],
    ] as const) {
      rememberDeletedSource(lib.db, {
        source: "twitter",
        sourceId,
        status,
        rawJson: null,
      });
    }

    expect(loadSyncRecovery(lib.db, "twitter").revivable).toEqual(
      new Set(["dead", "stuck"]),
    );
    expect(loadSyncRecovery(lib.db, "threads").revivable).toEqual(new Set());

    lib.save("dead", "ingesting");
    expect(loadSyncRecovery(lib.db, "twitter").revivable).toEqual(
      new Set(["stuck"]),
    );
    expect(forgetRevivedDeletions(lib.db, "twitter")).toBe(1);
    expect(lib.tombstones()).toEqual([
      { sourceId: "stuck", incomplete: true },
      { sourceId: "rejected", incomplete: false },
    ]);
  });

  it.each([
    ["its tombstone was forgotten", true],
    ["another computer's copy restored its tombstone", false],
  ])(
    "keeps a revived post deleted when it fails again and %s",
    (_, forgotten) => {
      const lib = library();
      rememberDeletedSource(lib.db, deleted("failed"));
      lib.save("100", "failed");
      if (forgotten) forgetRevivedDeletions(lib.db, "twitter");

      rememberDeletedSource(lib.db, {
        ...deleted("failed"),
        rawJson: {
          capture: {
            source: "twitter",
            id: "100",
            url: "https://x.com/a/status/100",
            media: [{ type: "video", url: "https://video.twimg.com/100.mp4" }],
          },
        },
      });
      lib.db.delete(saves).run();

      expect(loadSyncRecovery(lib.db, "twitter").revivable).toEqual(new Set());
      expect(lib.tombstones()).toEqual([
        { sourceId: "100", incomplete: false },
      ]);
    },
  );
});

describe("pickRecovery", () => {
  const seed = { title: "post" };
  const read = {
    sourceId: (entry: { id: string }) => entry.id,
    seed: (entry: { id: string; seeded: boolean }) =>
      entry.seeded ? seed : null,
  };

  it("queues each healable or revivable post once, and only with a Seed", () => {
    const entries = [
      { id: "heal", seeded: true },
      { id: "heal", seeded: true },
      { id: "revive", seeded: true },
      { id: "bare", seeded: false },
      { id: "fresh", seeded: true },
      { id: "healthy", seeded: true },
    ];
    const picked = pickRecovery(
      entries,
      {
        healable: new Set(["heal", "bare", "fresh"]),
        revivable: new Set(["revive"]),
      },
      read,
      new Set(["fresh"]),
    );
    expect(picked.map((entry) => entry.id)).toEqual(["heal", "revive"]);
  });
});
