import { saves, tasks } from "@pond/schema/db";
import type { NewTask, Save, Source } from "@pond/schema/db";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import { ulid } from "ulid";
import { getDb } from "../../db";
import type { Db } from "../../db";
import { withMutationScope } from "../executor";
import { persistSave } from "../persist-save";
import {
  isInteractiveTrigger,
  TaskPayloadSchema,
  withInteractivePriority,
} from "./priority";
import { createRetryGeneration } from "./queue-generations";
import type { RetryGenerationResult } from "./queue-generations";
import { kickReconciler } from "./reconciler-client";
import { abortRunningIngestForSave } from "./running-ingest";
import { maxAttemptsFor, planOps } from "./specs";

export function createPendingTasks(
  saveId: string,
  source: Source,
  now: Date,
  trigger: string | undefined,
  createId: () => string = ulid,
  generationId: string | null | undefined,
  url: string,
): Array<NewTask> {
  const interactive = isInteractiveTrigger(trigger);
  return planOps(source, url).map((op) => {
    const row: NewTask = {
      id: createId(),
      saveId,
      source,
      op,
      generationId: generationId ?? null,
      status: "pending",
      attempts: 0,
      maxAttempts: maxAttemptsFor(op),
      nextRunAt: now,
      createdAt: now,
      updatedAt: now,
    };
    if (interactive) row.payload = withInteractivePriority();
    return row;
  });
}

async function promoteInteractiveTasks(saveId: string): Promise<void> {
  const db = await getDb();
  const now = new Date();
  const rows = db
    .select({ id: tasks.id, payload: tasks.payload })
    .from(tasks)
    .where(and(eq(tasks.saveId, saveId), eq(tasks.status, "pending")))
    .all();
  for (const row of rows) {
    db.update(tasks)
      .set({
        payload: withInteractivePriority(TaskPayloadSchema.parse(row.payload)),
        nextRunAt: now,
        updatedAt: now,
      })
      .where(eq(tasks.id, row.id))
      .run();
  }
}

export async function promoteInteractiveSaveTasks(
  saveId: string,
): Promise<void> {
  await promoteInteractiveTasks(saveId);
}

export async function rependArchiveForCookies(saveId: string): Promise<void> {
  const db = await getDb();
  const now = new Date();
  if (!rependArchiveTasks(db, saveId, now)) return;
  await persistSave(
    saveId,
    { status: "ingesting", ingestStartedAt: now, ingestCompletedAt: null },
    { actorReason: "pipeline:enqueue:page-cookies" },
  );
}

export function rependArchiveTasks(db: Db, saveId: string, now: Date): boolean {
  const running = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.saveId, saveId), eq(tasks.status, "running")))
    .get();
  if (running) return false;
  db.update(tasks)
    .set({
      status: "pending",
      attempts: 0,
      generationId: null,
      cancellationFence: sql`${tasks.cancellationFence} + 1`,
      deferredReason: null,
      leaseOwner: null,
      leaseToken: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
      startedAt: null,
      failedAt: null,
      completedAt: null,
      lastError: null,
      nextRunAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(tasks.saveId, saveId),
        or(
          inArray(tasks.op, ["archive_page", "finalize"]),
          inArray(tasks.status, ["dead", "blocked"]),
        ),
      ),
    )
    .run();
  return true;
}

/**
 * Takes a Save's running tasks back from their workers. The raised fence rejects anything those
 * workers still try to write.
 * @remarks Call it inside the mutation scope, so a write already under way finishes first.
 */
export function releaseRunningTasks(db: Db, saveId: string, now: Date): void {
  db.update(tasks)
    .set({
      status: "pending",
      cancellationFence: sql`${tasks.cancellationFence} + 1`,
      leaseOwner: null,
      leaseToken: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
      startedAt: null,
      updatedAt: now,
    })
    .where(and(eq(tasks.saveId, saveId), eq(tasks.status, "running")))
    .run();
  abortRunningIngestForSave(saveId);
}

export function resetTasksForSave(
  saveId: string,
  reason: string,
  generationId?: string | null,
): Promise<void> {
  return withMutationScope(() => resetTasks(saveId, reason, generationId));
}

async function resetTasks(
  saveId: string,
  reason: string,
  generationId?: string | null,
): Promise<void> {
  const db = await getDb();
  const now = new Date();
  db.update(tasks)
    .set({
      status: "pending",
      attempts: 0,
      generationId: generationId ?? null,
      cancellationFence: sql`${tasks.cancellationFence} + 1`,
      deferredReason: null,
      leaseOwner: null,
      leaseToken: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
      startedAt: null,
      failedAt: null,
      completedAt: null,
      lastError: null,
      nextRunAt: now,
      updatedAt: now,
    })
    .where(eq(tasks.saveId, saveId))
    .run();
  abortRunningIngestForSave(saveId);
  db.update(saves)
    .set({ status: "ingesting", ingestStartedAt: now, ingestCompletedAt: null })
    .where(eq(saves.id, saveId))
    .run();
  if (isInteractiveTrigger(reason)) await promoteInteractiveTasks(saveId);
  log.info("[pond pipeline:enqueue] reset tasks", { saveId, reason });
}

/** Puts a skipped Save back in the Library and queues its ingest again, ahead of background work. */
export async function reviveSkippedSave(
  save: Pick<Save, "id" | "rawJson">,
  trigger: string | undefined,
  generationId?: string | null,
): Promise<void> {
  const reason = trigger ?? "user:save-skipped";
  await resetTasksForSave(save.id, reason, generationId);
  await persistSave(
    save.id,
    {
      status: "ingesting",
      ingestStartedAt: new Date(),
      ingestCompletedAt: null,
      rawJson: save.rawJson && { ...save.rawJson, importFilter: undefined },
    },
    { actorReason: reason },
  );
}

export async function retryFailedSaves(
  ids?: ReadonlyArray<string>,
  options?: Parameters<typeof createRetryGeneration>[1],
): Promise<number> {
  const result = await retryFailedSavesGeneration(ids, options);
  return result.queued;
}

async function retryFailedSavesGeneration(
  ids?: ReadonlyArray<string>,
  options?: Parameters<typeof createRetryGeneration>[1],
): Promise<RetryGenerationResult> {
  const result = await createRetryGeneration(ids, options);
  log.info("[pond pipeline:enqueue] retry failed generation", {
    generationId: result.generationId,
    requeued: result.queued,
    scoped: ids !== undefined && ids.length > 0,
  });
  if (result.queued > 0) kickReconciler();
  return result;
}
