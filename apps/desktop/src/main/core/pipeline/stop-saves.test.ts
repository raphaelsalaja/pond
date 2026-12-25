import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CANCEL_REASON, saves, SKIP_REASON, tasks } from "@pond/schema/db";
import type { SaveStatus, SyncAction, TaskStatus } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { registerSyncActionListener } from "../executor";
import { invalidatePrefs } from "../prefs";
import { cancelSavesIngest, pauseReconciler, skipSaves } from "./reconciler";
import { resumeStoppedSaves } from "./resume-stopped";
import { trackRunningIngest, untrackRunningIngest } from "./running-ingest";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

interface Seed {
  status?: SaveStatus;
  deletedAt?: Date;
  task?: TaskStatus;
}

async function seed(
  ids: ReadonlyArray<string>,
  { status = "ingesting", deletedAt, task = "pending" }: Seed = {},
): Promise<void> {
  const db = await getDb();
  db.transaction((tx) => {
    for (const id of ids) {
      tx.insert(saves)
        .values({
          id,
          source: "web",
          sourceId: id,
          url: `https://example.com/${id}`,
          status,
          deletedAt: deletedAt ?? null,
        })
        .run();
      for (const op of ["harvest_metadata", "finalize"] as const) {
        tx.insert(tasks)
          .values({
            id: `${id}:${op}`,
            saveId: id,
            source: "web",
            op,
            status: op === "finalize" ? "done" : task,
            cancellationFence: 3,
          })
          .run();
      }
    }
  });
}

async function statuses(): Promise<Record<string, SaveStatus>> {
  const db = await getDb();
  return Object.fromEntries(
    db
      .select({ id: saves.id, status: saves.status })
      .from(saves)
      .all()
      .map((row) => [row.id, row.status]),
  );
}

async function firstStep(id: string) {
  const db = await getDb();
  return db
    .select()
    .from(tasks)
    .all()
    .find((task) => task.id === `${id}:harvest_metadata`);
}

/** More than two commits' worth. */
const many = Array.from({ length: 450 }, (_, at) => `save-${at}`);

describe.skipIf(!nativeSqliteAvailable())("stopping many downloads", () => {
  let directory = "";
  let heard: Array<SyncAction> = [];
  let stopListening: (() => void) | undefined;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-stop-saves-"));
    app.setPath("userData", directory);
    invalidatePaths();
    invalidatePrefs();
    resolvePaths(join(directory, "Stop.pond"), directory);
    pauseReconciler();
    heard = [];
    stopListening = registerSyncActionListener((action) => heard.push(action));
  });

  afterEach(() => {
    stopListening?.();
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
    {
      name: "cancels",
      stop: cancelSavesIngest,
      status: "failed",
      reason: CANCEL_REASON,
    },
    { name: "skips", stop: skipSaves, status: "skipped", reason: SKIP_REASON },
  ] as const)(
    "$name every Save and announces each once, in order",
    async ({ stop, status, reason }) => {
      await seed(many);
      expect(await stop([...many, "save-0", "missing"])).toBe(many.length);
      expect(new Set(Object.values(await statuses()))).toEqual(
        new Set([status]),
      );
      expect(heard.map((action) => action.modelId)).toEqual(many);
      expect(heard.at(-1)).toMatchObject({
        data: { status },
        prevData: { status: "ingesting" },
        actor: "system",
      });
      expect(await firstStep("save-449")).toMatchObject({
        status: "cancelled",
        lastError: reason,
        cancellationFence: 4,
      });
      const db = await getDb();
      const finished = db
        .select()
        .from(tasks)
        .all()
        .filter((task) => task.op === "finalize");
      expect(new Set(finished.map((task) => task.status))).toEqual(
        new Set(["done"]),
      );
    },
  );

  it("leaves alone what each action doesn't apply to", async () => {
    await seed(["waiting"]);
    await seed(["failed"], { status: "failed" });
    await seed(["complete"], { status: "complete" });
    await seed(["trashed"], { deletedAt: new Date() });
    const all = ["waiting", "failed", "complete", "trashed"];

    expect(await skipSaves(all)).toBe(2);
    expect(await statuses()).toEqual({
      waiting: "skipped",
      failed: "skipped",
      complete: "complete",
      trashed: "ingesting",
    });
    expect(await cancelSavesIngest(all)).toBe(1);
    expect((await statuses()).trashed).toBe("failed");
  });

  it("stops a step that is running", async () => {
    await seed(["running"], { task: "running" });
    const controller = new AbortController();
    trackRunningIngest(
      { id: "running:harvest_metadata", saveId: "running" },
      controller,
    );
    try {
      await cancelSavesIngest(["running"]);
      expect(controller.signal.aborted).toBe(true);
    } finally {
      untrackRunningIngest("running:harvest_metadata");
    }
  });

  it("resumes every Save and announces each once, in order", async () => {
    await seed(many);
    await cancelSavesIngest(many);
    heard = [];
    expect(await resumeStoppedSaves([...many, "missing"])).toBe(many.length);
    expect(new Set(Object.values(await statuses()))).toEqual(
      new Set(["ingesting"]),
    );
    expect(heard.map((action) => action.modelId)).toEqual(many);
    expect(heard[0]).toMatchObject({
      data: { status: "ingesting" },
      prevData: { status: "failed" },
    });
    expect((await firstStep("save-449"))?.status).toBe("pending");
  });
});
