import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { app } from "electron";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";
import { closeDb, getDb, getGlobalDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import {
  cancelSaveIngest,
  kickReconciler,
  pauseAndDrainReconciler,
  startReconciler,
} from "./reconciler";
import { WORKERS } from "./reconciler-config";
import { TASK_LEASE_MS } from "./task-queue";

const MINUTE = 60_000;

const TaskRowSchema = z.object({
  status: z.string(),
  attempts: z.number(),
  error: z.string().nullable(),
  leaseExpiresAt: z.number().nullable(),
});

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const realImmediate = setImmediate;
const settle = () =>
  new Promise<void>((resolve) => {
    realImmediate(() => realImmediate(resolve));
  });

/** The queue's own reads and writes need real turns between the fake minutes. */
async function pass(minutes: number): Promise<void> {
  for (let second = 0; second < minutes * 60; second += 5) {
    await vi.advanceTimersByTimeAsync(5000);
    await settle();
  }
}

async function queueVideo(id: string): Promise<void> {
  const { $raw } = await getDb();
  $raw
    .prepare(
      `INSERT INTO saves (id, source, source_id, url, status)
      VALUES (?, 'youtube', ?, ?, 'ingesting')`,
    )
    .run(id, id, `https://www.youtube.com/watch?v=${id}`);
  $raw
    .prepare(
      `INSERT INTO tasks (id, save_id, source, op, status, max_attempts)
      VALUES (?, ?, 'youtube', 'fetch_video_ytdlp', 'pending', 3)`,
    )
    .run(`task-${id}`, id);
  kickReconciler();
}

async function task(id: string) {
  const { $raw } = await getDb();
  return TaskRowSchema.parse(
    $raw
      .prepare(
        `SELECT status, attempts, last_error AS error, lease_expires_at AS leaseExpiresAt
        FROM tasks WHERE id = ?`,
      )
      .get(`task-${id}`),
  );
}

/** Stands in for the download: takes this long unless the queue stops it. */
function simulateDownload(minutes: number) {
  const run = { started: 0, stopped: 0 };
  Object.assign(WORKERS, {
    fetch_video_ytdlp: (async (_saveId, _payload, ctx) => {
      run.started += 1;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, minutes * MINUTE);
        ctx.signal.addEventListener("abort", () => {
          run.stopped += 1;
          clearTimeout(timer);
          reject(new Error("download stopped"));
        });
      });
    }) satisfies (typeof WORKERS)["fetch_video_ytdlp"],
  });
  return run;
}

describe.skipIf(!nativeSqliteAvailable())("a long video download", () => {
  let directory = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-long-video-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Long.pond"));
    await getDb();
    /** The queue loads this on its first run, which the fake clock would not wait for. */
    await import("../split-save");
    vi.useFakeTimers({
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "setImmediate",
        "clearImmediate",
      ],
    });
    startReconciler();
    await pass(1);
  });

  afterEach(async () => {
    (await getDb()).$raw.exec("DELETE FROM saves");
  });

  afterAll(async () => {
    vi.useRealTimers();
    await pauseAndDrainReconciler();
    closeDb();
    /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("keeps its lease past the first one and finishes in one attempt", async () => {
    const run = simulateDownload(45);
    await queueVideo("long");
    await pass((TASK_LEASE_MS / MINUTE) * 2);

    const running = await task("long");
    expect(running.status).toBe("running");
    expect(running.leaseExpiresAt).toBeGreaterThan(Date.now());

    await pass(6);
    expect(await task("long")).toMatchObject({
      status: "done",
      attempts: 1,
      error: null,
    });
    expect(run).toEqual({ started: 1, stopped: 0 });
  });

  it("is stopped after an hour", async () => {
    const run = simulateDownload(600);
    await queueVideo("stuck");
    await pass(59);
    expect(run).toEqual({ started: 1, stopped: 0 });

    await pass(2);
    expect(run.stopped).toBe(1);
    expect(await task("stuck")).toMatchObject({
      attempts: 1,
      error: expect.stringContaining("worker watchdog"),
    });
  });

  it("stops when its Save is cancelled", async () => {
    const run = simulateDownload(45);
    await queueVideo("cancelled");
    await pass(30);

    expect(await cancelSaveIngest("cancelled")).toBe(true);
    await pass(1);
    expect(run).toEqual({ started: 1, stopped: 1 });
    expect((await task("cancelled")).status).toBe("cancelled");
  });
});
