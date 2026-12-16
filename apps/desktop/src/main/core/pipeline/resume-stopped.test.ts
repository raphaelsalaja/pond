import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SOURCE_SYNC_PREFS, saves, tasks } from "@pond/schema/db";
import type { Op, Save, TaskStatus } from "@pond/schema/db";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { invalidatePrefs } from "../prefs";
import { createAccount } from "../sync/accounts";
import { enqueue } from "./enqueue";
import { applyImportFilter, applyListFilter } from "./import-filter";
import { createRetryGeneration } from "./queue-generations";
import { cancelSavesIngest, pauseReconciler, skipSaves } from "./reconciler";
import { resumeStoppedSaves } from "./resume-stopped";
import { claimDueTasks } from "./task-queue";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seedSave(
  id: string,
  ops: Partial<Record<Op, TaskStatus>>,
  extractedAt = new Date(),
): Promise<void> {
  const db = await getDb();
  const url = `https://example.com/${id}`;
  db.insert(saves)
    .values({
      id,
      source: "web",
      sourceId: id,
      url,
      status: "ingesting",
      rawJson: storedAsRawJson({
        capture: { id, source: "web", url, media: [] },
        extractorId: "test",
        extractedAt: extractedAt.toISOString(),
      }),
    })
    .run();
  for (const [op, status] of Object.entries(ops)) {
    db.$raw
      .prepare(
        `INSERT INTO tasks (
          id, save_id, source, op, status, attempts, max_attempts, next_run_at, created_at
        ) VALUES (?, ?, 'web', ?, ?, 2, 5, 0, 0)`,
      )
      .run(`${id}:${op}`, id, op, status);
  }
}

async function load(id: string): Promise<Save> {
  const db = await getDb();
  const save = db.select().from(saves).where(eq(saves.id, id)).get();
  if (!save) throw new Error(`missing Save ${id}`);
  return save;
}

async function taskStates(id: string): Promise<Record<string, string>> {
  const db = await getDb();
  return Object.fromEntries(
    db
      .select({ op: tasks.op, status: tasks.status })
      .from(tasks)
      .where(eq(tasks.saveId, id))
      .all()
      .map((task) => [task.op, task.status]),
  );
}

function claim(op: Op, limit = 5) {
  return claimDueTasks({
    owner: "test",
    limit,
    availableInteractive: limit,
    availableBackground: limit,
    availableByOp: { [op]: limit },
  });
}

describe.skipIf(!nativeSqliteAvailable())("resuming stopped downloads", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-resume-stopped-"));
    app.setPath("userData", directory);
    invalidatePaths();
    invalidatePrefs();
    resolvePaths(join(directory, "Resume.pond"), directory);
    pauseReconciler();
  });

  afterEach(() => {
    closeDb();
    invalidatePaths();
    invalidatePrefs();
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  it.each([
    { name: "canceled", stop: (id: string) => cancelSavesIngest([id]) },
    { name: "skipped", stop: (id: string) => skipSaves([id]) },
  ])("picks a $name download up where it stopped", async ({ stop }) => {
    await seedSave("stopped", {
      harvest_metadata: "done",
      fetch_blobs: "pending",
      finalize: "pending",
    });
    expect(await stop("stopped")).toBe(1);
    expect(await claim("fetch_blobs")).toEqual([]);

    expect(await resumeStoppedSaves(["stopped"])).toBe(1);

    expect((await load("stopped")).status).toBe("ingesting");
    expect(await taskStates("stopped")).toEqual({
      harvest_metadata: "done",
      fetch_blobs: "pending",
      finalize: "pending",
    });
    const [claimed] = await claim("fetch_blobs");
    expect(claimed).toMatchObject({ saveId: "stopped", attempts: 0 });
  });

  it("waits behind downloads that were already queued", async () => {
    await seedSave("stopped", { harvest_metadata: "pending" });
    await cancelSavesIngest(["stopped"]);
    await seedSave("queued", { harvest_metadata: "pending" });
    const { $raw } = await getDb();
    $raw.exec("UPDATE tasks SET attempts = 0 WHERE save_id = 'queued'");

    await resumeStoppedSaves(["stopped"]);

    expect(
      (await claim("harvest_metadata")).map((task) => task.saveId),
    ).toEqual(["queued", "stopped"]);
  });

  it("reads the page again when its media links may have expired", async () => {
    const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const ops = { harvest_metadata: "done", finalize: "pending" } as const;
    await seedSave("media", { ...ops, fetch_blobs: "pending" }, lastWeek);
    await seedSave("no-media", ops, lastWeek);
    await skipSaves(["media", "no-media"]);

    expect(await resumeStoppedSaves(["media", "no-media"])).toBe(2);

    expect((await taskStates("media"))["harvest_metadata"]).toBe("pending");
    expect((await taskStates("no-media"))["harvest_metadata"]).toBe("done");
  });

  it("reopens the step that failed before the download was skipped", async () => {
    await seedSave("failed", {
      harvest_metadata: "dead",
      fetch_blobs: "blocked",
    });
    await skipSaves(["failed"]);

    expect(await resumeStoppedSaves(["failed"])).toBe(1);

    expect(await taskStates("failed")).toEqual({
      harvest_metadata: "pending",
      fetch_blobs: "pending",
    });
  });

  it("leaves failed, finished, running and trashed Saves alone", async () => {
    await seedSave("failed", { harvest_metadata: "dead" });
    await seedSave("finished", { harvest_metadata: "done" });
    await seedSave("running", { harvest_metadata: "running" });
    await seedSave("trashed", { harvest_metadata: "pending" });
    await skipSaves(["trashed"]);
    const { $raw } = await getDb();
    $raw.exec(`
      UPDATE saves SET status = 'failed' WHERE id = 'failed';
      UPDATE saves SET status = 'complete' WHERE id = 'finished';
      UPDATE saves SET deleted_at = 1 WHERE id = 'trashed';
    `);

    expect(
      await resumeStoppedSaves([
        "failed",
        "finished",
        "running",
        "trashed",
        "missing",
      ]),
    ).toBe(0);
    expect(await taskStates("running")).toEqual({
      harvest_metadata: "running",
    });
  });

  it("keeps Retry Failed away from downloads you stopped", async () => {
    await seedSave("canceled", { harvest_metadata: "pending" });
    await seedSave("skipped", { harvest_metadata: "pending" });
    await cancelSavesIngest(["canceled"]);
    await skipSaves(["skipped"]);

    expect((await createRetryGeneration()).queued).toBe(0);
  });

  it("keeps a Save your import settings skipped, without moving it ahead", async () => {
    await createAccount({
      source: "twitter",
      id: "images-only",
      sync: {
        ...DEFAULT_SOURCE_SYNC_PREFS,
        importScope: { mediaKinds: ["image"] },
      },
    });
    const { id } = await enqueue("https://x.com/alice/status/9050001", {
      trigger: "sync:twitter",
      accountId: "images-only",
    });
    const db = await getDb();
    /** The step that read the list finishes after the filter skips the Save, so nothing was captured. */
    db.update(tasks)
      .set({ status: "done" })
      .where(and(eq(tasks.saveId, id), eq(tasks.op, "harvest_metadata")))
      .run();
    expect(await applyImportFilter(await load(id))).toBe(true);

    expect(await resumeStoppedSaves([id])).toBe(1);

    const resumed = await load(id);
    expect(resumed.status).toBe("ingesting");
    expect(resumed.rawJson?.importFilter).toBeUndefined();
    expect(new Set(Object.values(await taskStates(id)))).toEqual(
      new Set(["pending"]),
    );
    expect(await applyListFilter(resumed)).toBe(false);
    expect(await applyImportFilter(resumed)).toBe(false);
    const background = await claimDueTasks({
      owner: "test",
      limit: 1,
      availableInteractive: 0,
      availableBackground: 1,
      availableByOp: { harvest_metadata: 1 },
    });
    expect(background.map((task) => task.saveId)).toEqual([id]);
  });
});
