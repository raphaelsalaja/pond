import { CANCEL_REASON, queueGenerations, saves, tasks } from "@pond/schema/db";
import type { NewSave, NewTask } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { wrapSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { createPendingTasks } from "../pipeline/enqueue-scheduling";
import { archiveRetryOf } from "../pipeline/priority";
/** The backfill lazy-loads the WARC stack. Loading it with the file keeps that cold load out of the first recovery test's 5s budget. */
import {
  ARCHIVE_VERSION,
  uncountArchiveTry,
} from "../pipeline/workers/archive-page";
import { archiveSiteForSave, startArchiveBackfill } from "./archive-backfill";

describe("archive backfill", () => {
  it("does not queue archives when automatic archiving is off", async () => {
    let asked = 0;
    const autoArchive = async () => {
      asked += 1;
      return false;
    };

    await expect(startArchiveBackfill("launch", autoArchive)).resolves.toEqual({
      ok: true,
      queued: 0,
    });
    expect(asked).toBeGreaterThan(0);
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

function setup() {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  initializePondSchema(sqlite, () => false);
  const db = wrapSqlite(sqlite);
  const runtime = {
    getDb: async () => db,
    kickReconciler: vi.fn(),
    async persistSave(id: string, patch: Partial<NewSave>) {
      db.update(saves).set(patch).where(eq(saves.id, id)).run();
      return null;
    },
  };
  const saveId = "archive-save";
  db.insert(saves)
    .values({
      id: saveId,
      source: "web",
      sourceId: saveId,
      url: "https://example.com/",
      status: "complete",
    })
    .run();
  db.insert(tasks)
    .values(
      createPendingTasks(
        saveId,
        "web",
        new Date(1),
        undefined,
        undefined,
        null,
        "https://example.com/",
      ).map((task): NewTask => ({
        ...task,
        status: task.op === "fetch_blobs" ? "dead" : "done",
      })),
    )
    .run();
  return { db, runtime, saveId };
}

describe.skipIf(!nativeSqliteAvailable())("archive task recovery", () => {
  it("leaves a complete Save alone when an earlier download failed", async () => {
    const { db, runtime, saveId } = setup();

    expect(
      await startArchiveBackfill("launch", async () => true, runtime),
    ).toEqual({
      ok: true,
      queued: 0,
    });
    expect(runtime.kickReconciler).not.toHaveBeenCalled();
    expect(
      db.select().from(saves).where(eq(saves.id, saveId)).get()?.status,
    ).toBe("complete");
    expect(
      db.select().from(tasks).where(eq(tasks.op, "archive_page")).get()?.status,
    ).toBe("done");
  });

  it.each([
    { op: "fetch_blobs", status: "cancelled" },
    { op: "archive_page", status: "cancelled" },
    { op: "finalize", status: "cancelled" },
    { op: "archive_page", status: "dead" },
  ] as const)("preserves user cancellation of $op ($status)", async (task) => {
    const { db, runtime, saveId } = setup();
    db.update(saves)
      .set({ status: "failed" })
      .where(eq(saves.id, saveId))
      .run();
    db.update(tasks).set({ status: "done" }).run();
    db.update(tasks)
      .set({ status: task.status, lastError: CANCEL_REASON })
      .where(eq(tasks.op, task.op))
      .run();
    const before = db.select().from(tasks).all();

    expect(
      await startArchiveBackfill("launch", async () => true, runtime),
    ).toEqual({
      ok: true,
      queued: 0,
    });
    expect(runtime.kickReconciler).not.toHaveBeenCalled();
    expect(db.select().from(tasks).all()).toEqual(before);
    expect(
      db.select().from(saves).where(eq(saves.id, saveId)).get()?.status,
    ).toBe("failed");
  });

  it.each([
    { generationStatus: "paused", taskStatus: "pending" },
    { generationStatus: "paused", taskStatus: "dead" },
    { generationStatus: "cancelling", taskStatus: "deferred" },
    { generationStatus: "cancelled", taskStatus: "pending" },
  ] as const)(
    "preserves $taskStatus archive work in a $generationStatus batch",
    async ({ generationStatus, taskStatus }) => {
      const { db, runtime, saveId } = setup();
      db.update(saves)
        .set({ status: "failed" })
        .where(eq(saves.id, saveId))
        .run();
      db.insert(queueGenerations)
        .values({ id: "retry", kind: "retry", status: generationStatus })
        .run();
      db.update(tasks).set({ status: "done" }).run();
      db.update(tasks)
        .set({ status: taskStatus, generationId: "retry" })
        .where(eq(tasks.op, "archive_page"))
        .run();
      const before = db.select().from(tasks).all();

      expect(
        await startArchiveBackfill("launch", async () => true, runtime),
      ).toEqual({
        ok: true,
        queued: 0,
      });
      expect(runtime.kickReconciler).not.toHaveBeenCalled();
      expect(db.select().from(tasks).all()).toEqual(before);
      expect(
        db.select().from(saves).where(eq(saves.id, saveId)).get()?.status,
      ).toBe("failed");
    },
  );

  it("preserves a cancellation made while another Save is persisted", async () => {
    const { db, runtime, saveId } = setup();
    const laterSaveId = "later-save";
    db.update(tasks).set({ status: "done" }).run();
    db.insert(saves)
      .values({
        id: laterSaveId,
        source: "web",
        sourceId: laterSaveId,
        url: "https://example.com/later",
        status: "complete",
      })
      .run();
    db.insert(tasks)
      .values(
        createPendingTasks(
          laterSaveId,
          "web",
          new Date(1),
          undefined,
          undefined,
          null,
          "https://example.com/later",
        ).map((task): NewTask => ({ ...task, status: "done" })),
      )
      .run();
    const persist = runtime.persistSave;
    const persisted: Array<string> = [];
    let cancelledSaveId = "";
    runtime.persistSave = async (id, patch) => {
      persisted.push(id);
      const result = await persist(id, patch);
      cancelledSaveId = id === saveId ? laterSaveId : saveId;
      db.update(tasks)
        .set({ status: "cancelled", lastError: CANCEL_REASON })
        .where(eq(tasks.saveId, cancelledSaveId))
        .run();
      return result;
    };

    expect(
      await startArchiveBackfill("launch", async () => true, runtime),
    ).toEqual({
      ok: true,
      queued: 1,
    });
    expect(persisted).toHaveLength(1);
    const cancelledTasks = db
      .select()
      .from(tasks)
      .where(eq(tasks.saveId, cancelledSaveId))
      .all();
    expect(cancelledTasks).toHaveLength(
      createPendingTasks(
        cancelledSaveId,
        "web",
        new Date(1),
        undefined,
        undefined,
        null,
        "https://example.com/cancelled",
      ).length,
    );
    expect(cancelledTasks.every((task) => task.status === "cancelled")).toBe(
      true,
    );
    expect(
      db.select().from(saves).where(eq(saves.id, cancelledSaveId)).get()
        ?.status,
    ).toBe("complete");
  });

  it("retries the failed download when a site archive is requested", async () => {
    const { db, runtime, saveId } = setup();

    expect(await archiveSiteForSave(saveId, runtime)).toEqual({ ok: true });
    expect(runtime.kickReconciler).toHaveBeenCalledOnce();
    expect(
      db.select().from(saves).where(eq(saves.id, saveId)).get()?.status,
    ).toBe("ingesting");
    const rows = db.select().from(tasks).all();
    expect(rows.find((task) => task.op === "fetch_blobs")?.status).toBe(
      "pending",
    );
    expect(rows.find((task) => task.op === "archive_page")).toMatchObject({
      status: "pending",
      payload: { scope: "site" },
    });
    expect(rows.find((task) => task.op === "finalize")?.status).toBe("pending");
    expect(rows.find((task) => task.op === "harvest_metadata")?.status).toBe(
      "done",
    );
  });
});

/** A Save whose page never archives: every run settles as done with no archive, and a login wall leaves no error either. */
function setupUnarchivable(lastError: string | null, payload?: JsonValue) {
  const { db, runtime, saveId } = setup();
  const archive = and(eq(tasks.saveId, saveId), eq(tasks.op, "archive_page"));
  const settle = () => {
    db.update(tasks).set({ status: "done" }).run();
    db.update(tasks).set({ lastError }).where(archive).run();
    db.update(saves).set({ status: "complete" }).run();
  };
  settle();
  if (payload) db.update(tasks).set({ payload }).where(archive).run();
  const start = async (trigger: "launch" | "user", autoArchive = true) => {
    const { queued } = await startArchiveBackfill(
      trigger,
      async () => autoArchive,
      runtime,
    );
    return queued;
  };
  /** How many Saves each launch queued. */
  const launches = async (count: number, autoArchive = true) => {
    const queued: Array<number> = [];
    for (let i = 0; i < count; i += 1) {
      queued.push(await start("launch", autoArchive));
      settle();
    }
    return queued;
  };
  const task = () => db.select().from(tasks).where(archive).get();
  return { db, runtime, saveId, settle, start, launches, task };
}

describe.skipIf(!nativeSqliteAvailable())("archive launch retries", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { page: "failing", lastError: "TransientError: no pages captured" },
    { page: "login-walled", lastError: null },
  ])("stops asking for a $page page after two launches", async (failure) => {
    const { launches, start, saveId, db } = setupUnarchivable(
      failure.lastError,
    );

    expect(await launches(5)).toEqual([1, 1, 0, 0, 0]);
    expect(await start("launch")).toBe(0);
    expect(
      db.select().from(saves).where(eq(saves.id, saveId)).get()?.status,
    ).toBe("complete");
  });

  it("tries a page that kept failing once every 30 days", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01") });
    const { launches } = setupUnarchivable(null);
    await launches(2);

    vi.setSystemTime(new Date("2026-01-30"));
    expect(await launches(1)).toEqual([0]);
    vi.setSystemTime(new Date("2026-02-01"));
    expect(await launches(3)).toEqual([1, 0, 0]);
  });

  it("tries again when the archive version changes", async () => {
    const { launches, task } = setupUnarchivable(null, {
      priority: "interactive",
      archiveRetry: { version: ARCHIVE_VERSION - 1, tries: 2, at: Date.now() },
    });

    expect(await launches(3)).toEqual([1, 1, 0]);
    expect(task()?.payload).toMatchObject({
      priority: "interactive",
      archiveRetry: { version: ARCHIVE_VERSION, tries: 2 },
    });
  });

  it("counts launches for a Save that never had an archive task", async () => {
    const { db, launches } = setupUnarchivable(null);
    db.delete(tasks).run();

    expect(await launches(3)).toEqual([1, 1, 0]);
  });

  it("tries a capped page when you ask, without counting it", async () => {
    const { launches, runtime, saveId, settle, start, task } =
      setupUnarchivable(null);
    await launches(2);
    const counted = { archiveRetry: archiveRetryOf(task()?.payload) };
    expect(counted).toMatchObject({ archiveRetry: { tries: 2 } });

    expect(await start("user")).toBe(1);
    expect(task()).toMatchObject({ status: "pending", payload: counted });
    settle();
    expect(await archiveSiteForSave(saveId, runtime)).toEqual({ ok: true });
    expect(task()).toMatchObject({
      status: "pending",
      payload: { ...counted, scope: "site" },
    });
    settle();
    expect(await launches(1)).toEqual([0]);
  });

  it("archives older Saves once automatic archiving is turned on", async () => {
    const { db, launches, saveId } = setupUnarchivable(null);

    expect(await launches(5, false)).toEqual([0, 0, 0, 0, 0]);
    /** Turned off between the queue and the run, so the worker skipped the page. */
    expect(await launches(2)).toEqual([1, 1]);
    uncountArchiveTry(db, saveId);

    expect(await launches(2)).toEqual([1, 0]);
  });

  it("asks for one page, not the site, after a site request fails", async () => {
    const { start, task } = setupUnarchivable("TransientError: offline", {
      scope: "site",
    });

    expect(await start("launch")).toBe(1);
    expect(task()?.payload).not.toHaveProperty("scope");
  });

  it("keeps the site scope when it updates a stored site archive", async () => {
    const { db, start, task } = setupUnarchivable(null, { scope: "site" });
    /** Without a manifest on disk, the archive reads as an old site archive. */
    db.update(saves)
      .set({
        files: [
          { kind: "archive", path: "archive.warc.gz", sha256: "a", size: 1 },
        ],
      })
      .run();

    expect(await start("launch")).toBe(1);
    expect(task()?.payload).toMatchObject({ scope: "site" });
  });

  it("leaves a site request made while the launch runs alone", async () => {
    const { db, runtime, start, saveId } = setupUnarchivable(null);
    const laterSaveId = "later-save";
    db.insert(saves)
      .values({
        id: laterSaveId,
        source: "web",
        sourceId: laterSaveId,
        url: "https://example.com/later",
        status: "complete",
      })
      .run();
    const persist = runtime.persistSave;
    let asked = "";
    runtime.persistSave = async (id, patch) => {
      const result = await persist(id, patch);
      if (!asked) {
        asked = id === saveId ? laterSaveId : saveId;
        await archiveSiteForSave(asked, runtime);
      }
      return result;
    };

    expect(await start("launch")).toBe(1);
    expect(
      db
        .select()
        .from(tasks)
        .where(and(eq(tasks.saveId, asked), eq(tasks.op, "archive_page")))
        .get()?.payload,
    ).toEqual({ scope: "site" });
  });
});
