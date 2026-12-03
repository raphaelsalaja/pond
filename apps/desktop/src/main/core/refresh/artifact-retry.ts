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
}

const defaultRuntime: ArtifactRetryRuntime = {
  getDb,
  persistSave,
  kickReconciler,
};

/** A failed optional task settles as `done` and keeps its `lastError`, which a success clears. A requested download reports its own failure. */
function canRetry(task: Pick<Task, "lastError" | "payload">): boolean {
  const payload = RetryCountSchema.parse(task.payload);
  return (
    !isTerminalTaskError(task.lastError) &&
    payload.requested !== true &&
    (payload.artifactRetry ?? 0) < MAX_RETRIES
  );
}

/**
 * Queues covers, videos, posters, and avatars again on complete Saves whose
 * task ran out of attempts on an error that can pass.
 * @remarks `finalize` stays done: it can send a complete Save back to harvest, and the Save completes once every task is done.
 */
export async function retryFailedArtifacts(
  runtime: ArtifactRetryRuntime = defaultRuntime,
): Promise<{ queued: number }> {
  const db = await runtime.getDb();
  const failed = db
    .select({
      id: tasks.id,
      saveId: tasks.saveId,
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
    .all()
    .filter(canRetry);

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
      const tried = RetryCountSchema.parse(task.payload).artifactRetry ?? 0;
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
