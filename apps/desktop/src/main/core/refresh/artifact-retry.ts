import { saves, tasks } from "@pond/schema/db";
import type { Op, Task } from "@pond/schema/db";
import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import { z } from "zod";
import type { Db } from "../../db";
import { getDb } from "../../db";
import { persistSave } from "../persist-save";
import { TaskPayloadSchema } from "../pipeline/priority";
import { kickReconciler } from "../pipeline/reconciler-client";
import { isTerminalTaskError } from "../pipeline/retry-policy";
import {
  sizeLimitRaised,
  skippedAtSizeLimit,
} from "../pipeline/video-size-limit";
import { getVideoDownloadPrefs } from "../prefs";

/** Post cards and web archives have their own backfills. */
const RETRIED_OPS = [
  "render_text_cover",
  "fetch_video_ytdlp",
  "ensure_poster",
  "fetch_avatar",
] as const satisfies ReadonlyArray<Op>;

const MAX_RETRIES = 2;

const RetryCountSchema = z
  .looseObject({
    artifactRetry: z.number().optional(),
    requested: z.boolean().optional(),
  })
  .catch({});

interface ArtifactRetryRuntime {
  getDb: () => Promise<Db>;
  persistSave: typeof persistSave;
  kickReconciler: () => void;
  getVideoDownloadPrefs: typeof getVideoDownloadPrefs;
}

const defaultRuntime: ArtifactRetryRuntime = {
  getDb,
  persistSave,
  kickReconciler,
  getVideoDownloadPrefs,
};

type FailedTask = Pick<Task, "source" | "lastError" | "payload">;

/** A failed optional task settles as `done` and keeps its `lastError`, which a success clears. A requested download reports its own failure. */
async function canRetry(
  task: FailedTask,
  runtime: ArtifactRetryRuntime,
): Promise<boolean> {
  const skippedAt = skippedAtSizeLimit(task.lastError);
  if (skippedAt !== null) {
    const prefs = await runtime.getVideoDownloadPrefs(task.source);
    return sizeLimitRaised(skippedAt, prefs.maxFileSizeMb);
  }
  const payload = RetryCountSchema.parse(task.payload);
  return (
    !isTerminalTaskError(task.lastError) &&
    payload.requested !== true &&
    (payload.artifactRetry ?? 0) < MAX_RETRIES
  );
}

/**
 * Queues covers, videos, posters, and avatars again on complete Saves whose
 * task ran out of attempts on an error that can pass, and videos the size
 * limit skipped once that limit is raised.
 * @remarks `finalize` stays done: it can send a complete Save back to harvest, and the Save completes once every task is done.
 */
export async function retryFailedArtifacts(
  runtime: ArtifactRetryRuntime = defaultRuntime,
): Promise<{ queued: number }> {
  const db = await runtime.getDb();
  const settled = db
    .select({
      id: tasks.id,
      saveId: tasks.saveId,
      source: saves.source,
      lastError: tasks.lastError,
      payload: tasks.payload,
    })
    .from(tasks)
    .innerJoin(saves, eq(saves.id, tasks.saveId))
    .where(
      and(
        inArray(tasks.op, [...RETRIED_OPS]),
        eq(tasks.status, "done"),
        isNotNull(tasks.lastError),
        eq(saves.status, "complete"),
        isNull(saves.deletedAt),
      ),
    )
    .all();
  const failed: typeof settled = [];
  for (const task of settled) {
    if (await canRetry(task, runtime)) failed.push(task);
  }

  const bySave = Map.groupBy(failed, (task) => task.saveId);
  let queued = 0;
  for (const [saveId, retries] of bySave) {
    /** An unfinished task belongs to the pipeline or to another repair, and it would keep the Save from completing. */
    const unfinished = db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.saveId, saveId), ne(tasks.status, "done")))
      .get();
    if (unfinished) continue;
    const now = new Date();
    for (const task of retries) {
      const { priority: _interactive, ...payload } = TaskPayloadSchema.parse(
        task.payload,
      );
      /** A raised size limit is a new reason to download, so earlier retries don't count against it. */
      const tried =
        skippedAtSizeLimit(task.lastError) === null
          ? (RetryCountSchema.parse(task.payload).artifactRetry ?? 0)
          : 0;
      db.update(tasks)
        .set({
          status: "pending",
          attempts: 0,
          payload: { ...payload, artifactRetry: tried + 1 },
          generationId: null,
          cancellationFence: sql`${tasks.cancellationFence} + 1`,
          deferredReason: null,
          startedAt: null,
          completedAt: null,
          lastError: null,
          nextRunAt: now,
          updatedAt: now,
        })
        .where(eq(tasks.id, task.id))
        .run();
    }
    await runtime.persistSave(
      saveId,
      { status: "ingesting", ingestStartedAt: now, ingestCompletedAt: null },
      { actorReason: "pipeline:artifact-retry" },
    );
    queued += 1;
  }
  if (queued > 0) {
    log.info("[pond artifact-retry] queued failed artifacts", { queued });
    runtime.kickReconciler();
  }
  return { queued };
}
