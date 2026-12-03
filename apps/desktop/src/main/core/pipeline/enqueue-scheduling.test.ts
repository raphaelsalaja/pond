import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queueGenerations, saves, tasks } from "@pond/schema/db";
import type { TaskStatus } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eventTables, libraryTables } from "../../database/tables";
import { closeDb, getDb, initializePondSchema } from "../../db";
import { invalidatePaths, resolvePaths, saveDir } from "../../paths";
import { withMutationScope } from "../executor";
import { persistSave } from "../persist-save";
import { refreshSave } from "../refresh";
import {
  createPendingTasks,
  rependArchiveTasks,
  resetTasksForSave,
} from "./enqueue-scheduling";
import { isInteractiveTask } from "./priority";
import type { DueTask } from "./reconciler-config";
import {
  savesWithRunningIngest,
  trackRunningIngest,
  untrackRunningIngest,
} from "./running-ingest";
import { runAsSaveWorker, StaleWorkerError } from "./save-writer";
import { claimDueTasks } from "./task-queue";
import { markDone } from "./task-settlement";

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

const SAVE_ID = "post";

async function seedSave(): Promise<void> {
  const { $raw } = await getDb();
  $raw
    .prepare(
      `INSERT INTO saves (id, source, source_id, url, status, title)
      VALUES (?, 'web', ?, 'https://example.com/post', 'ingesting', 'Original')`,
    )
    .run(SAVE_ID, SAVE_ID);
  const insertTask = $raw.prepare(
    `INSERT INTO tasks (
      id, save_id, source, op, status, max_attempts, next_run_at, created_at
    ) VALUES (?, ?, 'web', ?, 'pending', 5, 0, 0)`,
  );
  insertTask.run("harvest", SAVE_ID, "harvest_metadata");
  insertTask.run("blobs", SAVE_ID, "fetch_blobs");
}

function claim() {
  return claimDueTasks({
    owner: "test",
    limit: 4,
    availableInteractive: 4,
    availableBackground: 4,
    availableByOp: { harvest_metadata: 4, fetch_blobs: 4 },
    busySaveIds: savesWithRunningIngest(),
  });
}

async function startWorker(): Promise<{
  task: DueTask;
  signal: AbortSignal;
}> {
  const [task] = await claim();
  if (!task) throw new Error("Expected a task to claim");
  const controller = new AbortController();
  trackRunningIngest(task, controller);
  return { task, signal: controller.signal };
}

async function storedTitle(): Promise<string | null | undefined> {
  return (await getDb())
    .select({ title: saves.title })
    .from(saves)
    .where(eq(saves.id, SAVE_ID))
    .get()?.title;
}

function writeTitle(title: string) {
  return persistSave(SAVE_ID, { title }, { actorReason: "test:harvest" });
}

const resets = [
  {
    name: "a reseed",
    reset: () => resetTasksForSave(SAVE_ID, "enqueue:reseed-failed"),
  },
  { name: "a refresh", reset: () => refreshSave(SAVE_ID) },
  {
    name: "an overwriting refresh",
    reset: () => refreshSave(SAVE_ID, { overwrite: true }),
  },
];

describe.skipIf(!nativeSqliteAvailable())("one writer per Save", () => {
  let directory = "";

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-single-writer-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Writer.pond"));
    await seedSave();
  });

  afterEach(() => {
    untrackRunningIngest("harvest");
    untrackRunningIngest("blobs");
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each(resets)(
    "stops the running worker on $name and waits for it before the next",
    async ({ reset }) => {
      const { task, signal } = await startWorker();

      await reset();

      expect(signal.aborted).toBe(true);
      expect(await markDone(task)).toBe(false);
      expect(await claim()).toEqual([]);

      untrackRunningIngest(task.id);
      expect((await claim()).map((next) => next.id)).toEqual(["harvest"]);
    },
  );

  it.each(resets)(
    "rejects what the old worker writes after $name",
    async ({ reset }) => {
      const { task } = await startWorker();

      await runAsSaveWorker(task, async () => {
        await writeTitle("Before");
        await reset();
        await expect(writeTitle("Stale")).rejects.toThrow(StaleWorkerError);
        await expect(
          persistSave(
            SAVE_ID,
            {},
            {
              actorReason: "test:blobs",
              newFiles: [
                {
                  kind: "image",
                  filename: "stale.jpg",
                  bytes: Buffer.from("stale"),
                },
              ],
            },
          ),
        ).rejects.toThrow(StaleWorkerError);
      });

      expect(await storedTitle()).toBe("Before");
      const dir = saveDir(SAVE_ID);
      const media = existsSync(dir)
        ? readdirSync(dir).filter((name) => name !== "info.json")
        : [];
      expect(media).toEqual([]);

      untrackRunningIngest(task.id);
      const next = await startWorker();
      await runAsSaveWorker(next.task, () => writeTitle("Fresh"));
      expect(await storedTitle()).toBe("Fresh");
    },
  );

  it("lets a write already under way finish before a reset", async () => {
    const { task } = await startWorker();
    const order: Array<string> = [];

    const write = withMutationScope(async () => {
      await runAsSaveWorker(task, () => writeTitle("Finished"));
      order.push("write");
    });
    const reset = resetTasksForSave(SAVE_ID, "enqueue:force").then(() =>
      order.push("reset"),
    );
    await Promise.all([write, reset]);

    expect(order).toEqual(["write", "reset"]);
    expect(await storedTitle()).toBe("Finished");
  });

  it("still accepts your own edits while a worker is stale", async () => {
    await startWorker();
    await resetTasksForSave(SAVE_ID, "enqueue:force");

    await writeTitle("Mine");

    expect(await storedTitle()).toBe("Mine");
  });
});
