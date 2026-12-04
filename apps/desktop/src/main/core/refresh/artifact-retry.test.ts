import { DEFAULT_VIDEO_DOWNLOAD, saves, tasks } from "@pond/schema/db";
import type {
  NewSave,
  NewTask,
  Op,
  VideoDownloadSettings,
} from "@pond/schema/db";
import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { wrapSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { OversizedVideoError } from "../pipeline/video-size-limit";
import { retryFailedArtifacts } from "./artifact-retry";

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

const TRANSIENT = "TransientError: fetch-video-ytdlp: no video produced for a";

function setup(
  failed: Partial<NewTask> & { op: Op },
  others: Array<Partial<NewTask> & { op: Op }> = [],
) {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  initializePondSchema(sqlite, () => false);
  const db = wrapSqlite(sqlite);
  db.insert(saves)
    .values({
      id: "a",
      source: "youtube",
      sourceId: "a",
      url: "https://example.com/a",
      status: "complete",
      ingestCompletedAt: new Date(),
    })
    .run();
  const now = new Date();
  db.insert(tasks)
    .values(
      [failed, { op: "finalize" as const }, ...others].map((task) => ({
        id: `a-${task.op}`,
        saveId: "a",
        source: "youtube" as const,
        status: "done" as const,
        attempts: 3,
        nextRunAt: now,
        createdAt: now,
        updatedAt: now,
        ...task,
      })),
    )
    .run();
  let kicks = 0;
  const limit: VideoDownloadSettings = {
    ...DEFAULT_VIDEO_DOWNLOAD,
    maxFileSizeMb: 100,
  };
  const runtime = {
    getDb: async () => db,
    kickReconciler: () => {
      kicks += 1;
    },
    getVideoDownloadPrefs: async () => limit,
    async persistSave(id: string, patch: Partial<NewSave>) {
      db.update(saves).set(patch).where(eq(saves.id, id)).run();
      return null;
    },
  };
  const task = (op: Op) =>
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.saveId, "a"), eq(tasks.op, op)))
      .get();
  const status = () =>
    db.select().from(saves).where(eq(saves.id, "a")).get()?.status;
  return { db, runtime, task, status, limit, kicks: () => kicks };
}

describe.skipIf(!nativeSqliteAvailable())("retryFailedArtifacts", () => {
  it.each(["fetch_video_ytdlp", "render_text_cover"] as const)(
    "queues %s again when it ran out of attempts",
    async (op) => {
      const { runtime, task, status, kicks } = setup({
        op,
        lastError: TRANSIENT,
        payload: { priority: "interactive", force: true },
      });

      expect(await retryFailedArtifacts(runtime)).toEqual({ queued: 1 });
      expect(task(op)).toMatchObject({
        status: "pending",
        attempts: 0,
        lastError: null,
        payload: { force: true, artifactRetry: 1 },
      });
      expect(task("finalize")?.status).toBe("done");
      expect(status()).toBe("ingesting");
      expect(kicks()).toBe(1);
    },
  );

  it("stops after two retries", async () => {
    const { db, runtime } = setup({
      op: "fetch_video_ytdlp",
      lastError: TRANSIENT,
    });
    const queued: Array<number> = [];
    for (let launch = 0; launch < 3; launch += 1) {
      queued.push((await retryFailedArtifacts(runtime)).queued);
      db.update(tasks)
        .set({ status: "done", lastError: TRANSIENT })
        .where(eq(tasks.op, "fetch_video_ytdlp"))
        .run();
      db.update(saves).set({ status: "complete" }).run();
    }
    expect(queued).toEqual([1, 1, 0]);
  });

  it.each([
    ["succeeded", { lastError: null }],
    [
      "can't be fixed by retrying",
      { lastError: "TerminalError: fetch-video-ytdlp: unsupported" },
    ],
    [
      "was a requested download",
      { lastError: TRANSIENT, payload: { requested: true } },
    ],
  ])("leaves a task alone when it %s", async (_label, failed) => {
    const { runtime, status } = setup({ op: "fetch_video_ytdlp", ...failed });

    expect(await retryFailedArtifacts(runtime)).toEqual({ queued: 0 });
    expect(status()).toBe("complete");
  });

  it.each([250, null])(
    "leaves a video over the size limit alone until the limit is %s",
    async (raised) => {
      const error = new OversizedVideoError("a", 100);
      const { runtime, task, limit } = setup({
        op: "fetch_video_ytdlp",
        lastError: `${error.name}: ${error.message}`,
        payload: { requested: true, artifactRetry: 2 },
      });

      expect(await retryFailedArtifacts(runtime)).toEqual({ queued: 0 });

      limit.maxFileSizeMb = raised;
      expect(await retryFailedArtifacts(runtime)).toEqual({ queued: 1 });
      expect(task("fetch_video_ytdlp")).toMatchObject({
        status: "pending",
        payload: { requested: true, artifactRetry: 1 },
      });
    },
  );

  it("leaves a Save with a dead task to its own repair", async () => {
    const { runtime, status } = setup(
      { op: "fetch_video_ytdlp", lastError: TRANSIENT },
      [{ op: "fetch_blobs", status: "dead" }],
    );

    expect(await retryFailedArtifacts(runtime)).toEqual({ queued: 0 });
    expect(status()).toBe("complete");
  });
});
