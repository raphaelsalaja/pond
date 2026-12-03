import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueGenerations, saves, tasks } from "@pond/schema/db";
import type { TaskStatus } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eventTables, libraryTables } from "../../database/tables";
import { closeDb, getDb, initializePondSchema } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { enqueue } from "./enqueue";
import { createPendingTasks, rependArchiveTasks } from "./enqueue-scheduling";
import { isInteractiveTask } from "./priority";

describe("createPendingTasks", () => {
  it("preserves planned operation order and interactive priority", () => {
    const now = new Date(1);
    let nextId = 0;
    const rows = createPendingTasks(
      "save-id",
      "web",
      now,
      "toolbar",
      () => `task-${nextId++}`,
      null,
      "https://example.com/article",
    );

    expect(rows.map((row) => row.op)).toEqual([
      "harvest_metadata",
      "fetch_avatar",
      "render_text_cover",
      "fetch_blobs",
      "archive_page",
      "finalize",
    ]);
    expect(rows.map((row) => row.id)).toEqual([
      "task-0",
      "task-1",
      "task-2",
      "task-3",
      "task-4",
      "task-5",
    ]);
    expect(
      rows.every((row) => isInteractiveTask({ payload: row.payload ?? null })),
    ).toBe(true);
    expect(rows.every((row) => row.nextRunAt === now)).toBe(true);
  });

  it("keeps background tasks unprioritized and local saves taskless", () => {
    const background = createPendingTasks(
      "save-id",
      "twitter",
      new Date(1),
      "sync:twitter",
      undefined,
      null,
      "https://x.com/alice/status/1",
    );

    expect(
      background.every(
        (row) => row.payload === null || row.payload === undefined,
      ),
    ).toBe(true);
    expect(
      createPendingTasks(
        "local-id",
        "local",
        new Date(1),
        "toolbar",
        undefined,
        null,
        "",
      ),
    ).toEqual([]);
  });
});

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

function archiveTasks(statuses: ReadonlyArray<TaskStatus>) {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  initializePondSchema(sqlite, () => false);
  const db = Object.assign(
    drizzle(sqlite, { schema: { ...libraryTables, ...eventTables } }),
    { $raw: sqlite },
  );
  const at = new Date(1);
  db.insert(saves)
    .values({
      id: "web-save",
      source: "web",
      sourceId: "web-save",
      url: "https://example.com/",
      status: "complete",
    })
    .run();
  db.insert(queueGenerations)
    .values({ id: "old-generation", kind: "retry", status: "done" })
    .run();
  db.insert(tasks)
    .values(
      createPendingTasks(
        "web-save",
        "web",
        at,
        undefined,
        undefined,
        null,
        "https://example.com/",
      ).map((task, index) => ({
        ...task,
        status: statuses[index] ?? "done",
        attempts: 3,
        generationId: "old-generation",
        cancellationFence: 2,
        deferredReason: "retry_backoff" as const,
        leaseOwner: "old-worker",
        leaseToken: "old-lease",
        leaseExpiresAt: at,
        heartbeatAt: at,
        startedAt: at,
        failedAt: at,
        completedAt: at,
        lastError: "Previous attempt failed",
      })),
    )
    .run();
  return {
    db,
    read: () =>
      db.select().from(tasks).where(eq(tasks.saveId, "web-save")).all(),
  };
}

describe.skipIf(!nativeSqliteAvailable())("rependArchiveTasks", () => {
  it("retries failed prerequisites and clears stale task state", () => {
    /** Every non-harvest task must hit a reset condition: dead/blocked status, or the archive/finalize op. */
    const { db, read } = archiveTasks([
      "done",
      "blocked",
      "dead",
      "dead",
      "done",
      "done",
    ]);
    const before = read();
    const at = new Date(100);

    expect(rependArchiveTasks(db, "web-save", at)).toBe(true);

    const after = read();
    expect(after.find((task) => task.op === "harvest_metadata")).toEqual(
      before.find((task) => task.op === "harvest_metadata"),
    );
    const restarted = after.filter((task) => task.op !== "harvest_metadata");
    expect(restarted).toHaveLength(5);
    for (const task of restarted) {
      expect(task).toMatchObject({
        status: "pending",
        attempts: 0,
        generationId: null,
        cancellationFence: 3,
        deferredReason: null,
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        startedAt: null,
        failedAt: null,
        completedAt: null,
        lastError: null,
        nextRunAt: at,
        updatedAt: at,
      });
    }
  });

  it("preserves completed and cancelled prerequisite tasks", () => {
    const { db, read } = archiveTasks([
      "done",
      "done",
      "cancelled",
      "cancelled",
      "cancelled",
      "cancelled",
    ]);
    const before = read();

    expect(rependArchiveTasks(db, "web-save", new Date(100))).toBe(true);

    const after = read();
    for (const op of ["harvest_metadata", "render_text_cover", "fetch_blobs"]) {
      expect(after.find((task) => task.op === op)).toEqual(
        before.find((task) => task.op === op),
      );
    }
    expect(after.find((task) => task.op === "archive_page")?.status).toBe(
      "pending",
    );
    expect(after.find((task) => task.op === "finalize")?.status).toBe(
      "pending",
    );
  });

  it("does not change a Save's tasks while one task is running", () => {
    const { db, read } = archiveTasks([
      "done",
      "done",
      "dead",
      "running",
      "done",
      "done",
    ]);
    const before = read();

    expect(rependArchiveTasks(db, "web-save", new Date(100))).toBe(false);
    expect(read()).toEqual(before);
  });
});

async function savesWithId(sourceId: string) {
  const db = await getDb();
  return db.select().from(saves).where(eq(saves.sourceId, sourceId)).all();
}

async function opensPin9086(): Promise<string> {
  return "https://www.pinterest.com/pin/9086/sent/?invite_code=abc";
}

describe.skipIf(!nativeSqliteAvailable())("enqueue identity", () => {
  let dir = "";

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-enqueue-identity-"));
    invalidatePaths();
    resolvePaths(join(dir, "Identity.pond"), dir);
  });

  afterAll(() => {
    closeDb();
    invalidatePaths();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  it("gives callers that save one post at once the same Save", async () => {
    const url = "https://x.com/jack/status/9081";
    const results = await Promise.all([
      enqueue(url, { trigger: "user:quickAdd" }),
      enqueue(url, { trigger: "toolbar" }),
      enqueue(url, { trigger: "sync:twitter" }),
    ]);

    const rows = await savesWithId("9081");
    expect(rows).toHaveLength(1);
    expect(new Set(results.map((result) => result.id))).toEqual(
      new Set([rows[0]?.id]),
    );
    expect(results.filter((result) => result.created)).toHaveLength(1);
    const db = await getDb();
    const orphans = db
      .select({ saveId: tasks.saveId })
      .from(tasks)
      .all()
      .filter((task) => task.saveId !== rows[0]?.id);
    expect(orphans).toEqual([]);
  });

  it("finishes a bulk enqueue that loses one post to another caller", async () => {
    const items = ["9082", "9083", "9084"].map((id) => ({
      url: `https://x.com/jack/status/${id}`,
    }));
    const [first, second] = await Promise.all([
      enqueue(items, { trigger: "sync:twitter" }),
      enqueue(items.slice(1), { trigger: "watch:twitter" }),
    ]);

    expect([first.failed, second.failed]).toEqual([0, 0]);
    expect(first.created + second.created).toBe(3);
    expect(first.existing + second.existing).toBe(2);
    expect(first.createdIds.length + second.createdIds.length).toBe(3);
    expect(await savesWithId("9083")).toHaveLength(1);
  });

  it("meets a mobile Twitter link and the post it opens", async () => {
    const mobile = await enqueue("https://mobile.twitter.com/jack/status/9085");
    const post = await enqueue("https://x.com/jack/status/9085");

    expect(post).toEqual({ id: mobile.id, created: false });
  });

  it("meets a Pinterest short link and the pin it opens", async () => {
    const pin = await enqueue("https://www.pinterest.com/pin/9086/");
    const short = await enqueue("https://pin.it/meetsPin", {
      followShortLink: opensPin9086,
    });
    const bulk = await enqueue([{ url: "https://pin.it/meetsPin" }], {
      followShortLink: opensPin9086,
    });

    expect(short).toEqual({ id: pin.id, created: false });
    expect(bulk).toMatchObject({ created: 0, existing: 1, failed: 0 });
  });

  it("keeps a short link it couldn't resolve, and finds that Save again", async () => {
    const first = await enqueue("https://pin.it/offline", {
      followShortLink: () => Promise.reject(new Error("offline")),
    });
    const again = await enqueue("https://pin.it/offline", {
      followShortLink: async () => "https://www.pinterest.com/pin/9087/",
    });

    expect(first.created).toBe(true);
    expect(again).toEqual({ id: first.id, created: false });
  });
});
