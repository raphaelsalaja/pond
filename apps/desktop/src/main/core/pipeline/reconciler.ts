import { CANCEL_REASON, OPS, SKIP_REASON, saves, tasks } from "@pond/schema/db";
import type { Source } from "@pond/schema/db";
import type {
  PipelineTaskAttemptEvent,
  PipelineTaskEvent,
} from "@pond/schema/events";
import { and, eq, inArray, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import { z } from "zod";
import { getDb } from "../../db";
import { labelWork } from "../../lib/main-thread-work";
import { commitEvent, startTaskEvent, toErrorInfo } from "../../lib/wide-event";
import { registerTrashIngestHandler } from "../executor";
import { persistSave } from "../persist-save";
import {
  isMediaDownload,
  isWaitingForConnection,
  noteConnectionGap,
  noteSiteAnswered,
} from "./connection";
import { downloadActivity } from "./download-activity";
import { canDispatchTask, isInteractiveTask } from "./priority";
import {
  cancelQueueGeneration,
  completeQueueGenerationIfSettled,
  retryStrandedCompleteSaves,
  sweepSettledQueueGenerations,
} from "./queue-generations";
import { loadManualPauses, noteSuccess } from "./rate-governor";
import {
  LibrarySwitchInterrupt,
  MAX_BACKGROUND_INFLIGHT,
  MAX_GLOBAL_INFLIGHT,
  MAX_INTERACTIVE_INFLIGHT,
  MAX_REQUESTS_PER_SOURCE,
  metrics,
  ORPHAN_SWEEP_INTERVAL_MS,
  PER_OP_CONCURRENCY,
  POLL_INTERVAL_MS,
  TASK_WATCHDOG_MS,
  WORKERS,
  WorkerWatchdogError,
} from "./reconciler-config";
import type { DueTask } from "./reconciler-config";
import {
  abortAllRunningIngest,
  abortRunningIngest,
  savesWithRunningIngest,
  trackRunningIngest,
  untrackRunningIngest,
} from "./running-ingest";
import { runAsSaveWorker } from "./save-writer";
import { endSourceProbe, withSourceTaskLease } from "./source-admission";
import { isSourceTask } from "./source-tasks";
import {
  claimDueTasks,
  extendOwnedLeasesSync,
  heartbeatTaskLease,
  ingestLeaseStillRunnable,
  recoverExpiredLeases,
  releaseOwnedLeasesSync,
  releaseWebHostWaiter,
  sweepOrphanTasks,
  sweepTasklessIngestingSaves,
  TASK_LEASE_MS,
} from "./task-queue";
import {
  enrichTaskEventWithSave,
  gateForSource,
  handleFailure,
  isLibrarySwitchInterrupt,
  markDone,
  maybeFinalizeSave,
  sweepSettledIngestingSaves,
} from "./task-settlement";
import {
  releaseTrashedIngestSync,
  resumeTrashedIngestSync,
} from "./trash-ingest";

const TaskPayloadSchema = z.json().catch(null);
const LEASE_OWNER = `main:${process.pid}`;

let started = false;
let paused = false;
let pausedBeforeSuspend = false;
let suspended = false;
let pollTimer: NodeJS.Timeout | null = null;
let kickPending = false;
/** Overlapping ticks would claim against stale in-flight counts and leave the extra leases undispatched. */
let tickRunning = false;
let tickRequested = false;
let nextOrphanSweepAt = 0;
const inflightByOp = {
  harvest_metadata: 0,
  capture_tweet: 0,
  render_text_cover: 0,
  fetch_blobs: 0,
  archive_page: 0,
  fetch_video_ytdlp: 0,
  ensure_poster: 0,
  fetch_avatar: 0,
  finalize: 0,
};
let inflightGlobal = 0;
let inflightInteractive = 0;
/** Tasks running now that may be talking to their Source's site. */
const inflightRequests = new Map<Source, number>();
const pendingWork = new Set<Promise<unknown>>();
function track<T>(work: Promise<T>): Promise<T> {
  const settled = work.then(
    () => {},
    () => {},
  );
  pendingWork.add(settled);
  void settled.then(() => pendingWork.delete(settled));
  return work;
}
export async function pauseAndDrainReconciler(
  timeoutMs = 60_000,
): Promise<boolean> {
  const wasPaused = paused;
  pauseReconciler();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      (async () => {
        while (pendingWork.size) await Promise.all(pendingWork);
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "Background saves are still finishing. Try the library operation again shortly.",
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
    return wasPaused;
  } catch (error) {
    if (!wasPaused) resumeReconciler();
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function interruptAndDrainReconciler(
  timeoutMs?: number,
): Promise<boolean> {
  const wasPaused = paused;
  pauseReconciler();
  abortAllRunningIngest(new LibrarySwitchInterrupt());
  try {
    await pauseAndDrainReconciler(timeoutMs);
  } catch (error) {
    if (!wasPaused) resumeReconciler();
    throw error;
  }
  return wasPaused;
}

/** Runs the startup lease and orphan recovery again after the open Library changes. */
export async function reinitializeReconciler(): Promise<void> {
  if (!started) return;
  await track(labelWork("pipeline:recovery", initializeReconciler));
}

export function isReconcilerPaused(): boolean {
  return paused;
}

export interface PipelineSnapshot {
  paused: boolean;
  inflight: number;
}

export function pipelineSnapshot(): PipelineSnapshot {
  return { paused, inflight: inflightGlobal };
}

export function pauseReconciler(): void {
  if (paused) return;
  paused = true;
  log.info("[pond pipeline:reconciler] paused");
}

export function resumeReconciler(): void {
  if (!paused) return;
  paused = false;
  log.info("[pond pipeline:reconciler] resumed");
  kickReconciler();
}

export async function suspendReconciler(): Promise<void> {
  if (suspended) return;
  suspended = true;
  pausedBeforeSuspend = paused;
  pauseReconciler();
  const db = await getDb();
  const at = Date.now();
  extendOwnedLeasesSync(db.$raw, LEASE_OWNER, at, false);
}

export async function resumeReconcilerAfterSuspend(): Promise<void> {
  if (!suspended) return;
  suspended = false;
  noteConnectionGap();
  const db = await getDb();
  const at = Date.now();
  extendOwnedLeasesSync(db.$raw, LEASE_OWNER, at, true);
  if (!pausedBeforeSuspend) resumeReconciler();
}

/** Hands running tasks back to the queue before Pond quits. Their leases are gone, so late results are ignored. */
export async function releaseReconcilerForQuit(): Promise<void> {
  if (!started) return;
  pauseReconciler();
  const db = await getDb();
  releaseOwnedLeasesSync(db.$raw, LEASE_OWNER, Date.now());
}

export async function cancelSaveIngest(saveId: string): Promise<boolean> {
  const db = await getDb();
  const save = db
    .select({ status: saves.status })
    .from(saves)
    .where(eq(saves.id, saveId))
    .get();
  if (save?.status !== "ingesting") return false;

  const running = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.saveId, saveId), eq(tasks.status, "running")))
    .all();
  for (const { id } of running) abortRunningIngest(id);

  db.update(tasks)
    .set({
      status: "cancelled",
      lastError: CANCEL_REASON,
      cancellationFence: sql`${tasks.cancellationFence} + 1`,
      leaseOwner: null,
      leaseToken: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
      completedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tasks.saveId, saveId),
        inArray(tasks.status, ["pending", "deferred", "running", "blocked"]),
      ),
    )
    .run();

  await persistSave(
    saveId,
    { status: "failed" },
    { actorReason: "user:cancel-ingest" },
  );
  log.info("[pond pipeline:reconciler] cancelled save ingest", { saveId });
  return true;
}

export async function cancelSavesIngest(
  saveIds: ReadonlyArray<string>,
): Promise<number> {
  let cancelled = 0;
  for (const id of new Set(saveIds)) {
    if (await cancelSaveIngest(id)) cancelled += 1;
  }
  return cancelled;
}

export async function cancelAllIngest(): Promise<number> {
  const wasPaused = paused;
  pauseReconciler();
  const db = await getDb();
  const rows = db
    .select({ id: saves.id })
    .from(saves)
    .where(eq(saves.status, "ingesting"))
    .all();
  const cancelled = await cancelSavesIngest(rows.map((row) => row.id));
  if (!wasPaused) resumeReconciler();
  log.info("[pond pipeline:reconciler] cancelled all ingest", { cancelled });
  return cancelled;
}

export async function cancelGeneration(generationId: string): Promise<number> {
  const runningIds = await cancelQueueGeneration(generationId);
  for (const id of runningIds) abortRunningIngest(id);
  log.info("[pond pipeline:reconciler] cancelled generation", {
    generationId,
    running: runningIds.length,
  });
  return runningIds.length;
}

export async function skipSaves(ids: ReadonlyArray<string>): Promise<number> {
  const db = await getDb();
  let skipped = 0;
  for (const saveId of ids) {
    const save = db
      .select({ status: saves.status, deletedAt: saves.deletedAt })
      .from(saves)
      .where(eq(saves.id, saveId))
      .get();
    if (!save || save.deletedAt) continue;
    if (save.status === "skipped" || save.status === "complete") continue;

    const running = db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.saveId, saveId), eq(tasks.status, "running")))
      .all();
    for (const { id } of running) abortRunningIngest(id);

    await persistSave(
      saveId,
      { status: "skipped" },
      { actorReason: "user:skip-ingest" },
    );
    db.update(tasks)
      .set({
        status: "cancelled",
        lastError: SKIP_REASON,
        cancellationFence: sql`${tasks.cancellationFence} + 1`,
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tasks.saveId, saveId),
          inArray(tasks.status, ["pending", "deferred", "running", "blocked"]),
        ),
      )
      .run();
    skipped += 1;
  }
  log.info("[pond pipeline:reconciler] skipped saves", { skipped });
  return skipped;
}

export function startReconciler(): void {
  if (started) return;
  started = true;
  log.info("[pond pipeline:reconciler] starting");
  void track(labelWork("pipeline:recovery", initializeReconciler)).catch(
    (cause: unknown) =>
      log.error("[pond pipeline:reconciler] initialization failed", cause),
  );
}

export function kickReconciler(): void {
  if (!started) return;
  if (kickPending) return;
  kickPending = true;
  setImmediate(() => {
    kickPending = false;
    void track(labelWork("pipeline:queue", tick));
  });
}

async function initializeReconciler(): Promise<void> {
  await loadManualPauses();
  await endSourceProbe(null, "open");
  await recoverExpiredLeases();
  await releaseIngestForTrashedSaves(null);
  await sweepOrphanTasks();
  await sweepSettledIngestingSaves();
  /** Runs before the taskless sweep, which would harvest half-made slides again. */
  await finishInterruptedSplits();
  await sweepTasklessIngestingSaves();
  await sweepSettledQueueGenerations();
  const retried = await retryStrandedCompleteSaves();
  if (retried > 0) {
    log.info("[pond pipeline:reconciler] retried stranded complete saves", {
      count: retried,
    });
  }
  nextOrphanSweepAt = Date.now() + ORPHAN_SWEEP_INTERVAL_MS;
  schedulePoll(POLL_INTERVAL_MS);
  await tick();
}

async function finishInterruptedSplits(): Promise<void> {
  try {
    const splits = await import("../split-save");
    await splits.finishInterruptedSplits();
  } catch (error) {
    log.warn("[pond pipeline:reconciler] split recovery failed", error);
  }
}

function schedulePoll(ms: number): void {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = setTimeout(() => {
    if (!started) return;
    /** New and finished work kicks the queue itself, so an outage costs no more than asking whether it has ended. */
    if (isWaitingForConnection()) {
      schedulePoll(POLL_INTERVAL_MS);
      return;
    }
    void track(labelWork("pipeline:queue", tick)).finally(() =>
      schedulePoll(POLL_INTERVAL_MS),
    );
  }, ms);
}

async function tick(): Promise<void> {
  if (tickRunning) {
    tickRequested = true;
    return;
  }
  tickRunning = true;
  try {
    do {
      tickRequested = false;
      await claimAndDispatch();
    } while (tickRequested);
  } finally {
    tickRunning = false;
  }
}

/** The web Source reads many sites, so it is limited per host instead. */
function requestRoom(source: Source): number {
  if (source === "web") return Infinity;
  return MAX_REQUESTS_PER_SOURCE - (inflightRequests.get(source) ?? 0);
}

async function claimAndDispatch(): Promise<void> {
  if (!started || paused) return;
  if (Date.now() >= nextOrphanSweepAt) {
    nextOrphanSweepAt = Date.now() + ORPHAN_SWEEP_INTERVAL_MS;
    void track(sweepOrphanTasks()).catch((cause: unknown) =>
      log.warn(
        "[pond pipeline:reconciler] periodic orphan sweep failed",
        cause,
      ),
    );
    void track(recoverExpiredLeases()).catch((cause: unknown) =>
      log.warn(
        "[pond pipeline:reconciler] periodic lease recovery failed",
        cause,
      ),
    );
    void track(sweepTasklessIngestingSaves()).catch((cause: unknown) =>
      log.warn(
        "[pond pipeline:reconciler] periodic taskless sweep failed",
        cause,
      ),
    );
    void track(sweepSettledIngestingSaves()).catch((cause: unknown) =>
      log.warn(
        "[pond pipeline:reconciler] periodic settlement sweep failed",
        cause,
      ),
    );
    void track(releaseIngestForTrashedSaves(null)).catch((cause: unknown) =>
      log.warn("[pond pipeline:reconciler] periodic trash sweep failed", cause),
    );
    void track(sweepSettledQueueGenerations()).catch((cause: unknown) =>
      log.warn(
        "[pond pipeline:reconciler] periodic generation sweep failed",
        cause,
      ),
    );
  }
  const globalRoom = MAX_GLOBAL_INFLIGHT - inflightGlobal;
  if (globalRoom <= 0) return;
  const waiting = isWaitingForConnection();
  const availableByOp = z
    .record(z.enum(OPS), z.number())
    .parse(
      Object.fromEntries(
        OPS.map((op) => [
          op,
          waiting && isMediaDownload(op)
            ? 0
            : Math.max(0, PER_OP_CONCURRENCY[op] - inflightByOp[op]),
        ]),
      ),
    );
  const due = await claimDueTasks({
    owner: LEASE_OWNER,
    limit: globalRoom,
    availableInteractive: Math.max(
      0,
      MAX_INTERACTIVE_INFLIGHT - inflightInteractive,
    ),
    availableBackground: Math.max(
      0,
      MAX_BACKGROUND_INFLIGHT - (inflightGlobal - inflightInteractive),
    ),
    availableByOp,
    requestRoom: waiting ? () => 0 : requestRoom,
    busySaveIds: savesWithRunningIngest(),
  });
  if (due.length === 0) return;
  for (const task of due) {
    if (
      !canDispatchTask({
        interactive: isInteractiveTask(task),
        paused,
        inflightGlobal,
        inflightInteractive,
        inflightForOp: inflightByOp[task.op],
        opCap: PER_OP_CONCURRENCY[task.op],
        backgroundCap: MAX_BACKGROUND_INFLIGHT,
        interactiveCap: MAX_INTERACTIVE_INFLIGHT,
      })
    ) {
      continue;
    }
    void track(labelWork(`pipeline:${task.op}`, () => dispatchTask(task)));
  }
}

async function dispatchTask(task: DueTask): Promise<void> {
  const leaseToken = task.leaseToken;
  if (!leaseToken) return;
  const interactive = isInteractiveTask(task);
  const requests = isSourceTask(task.op) && !task.local;
  const countRequest = (change: number) => {
    if (!requests) return;
    const running = inflightRequests.get(task.source) ?? 0;
    inflightRequests.set(task.source, running + change);
  };
  countRequest(1);
  inflightByOp[task.op]++;
  inflightGlobal++;
  if (interactive) inflightInteractive++;
  metrics.tasksDispatched++;
  const controller = new AbortController();
  trackRunningIngest(task, controller);
  const ev: PipelineTaskEvent = startTaskEvent({
    saveId: task.saveId,
    source: task.source,
    op: task.op,
    taskId: task.id,
    attempts: task.attempts,
    maxAttempts: task.maxAttempts,
  });
  await enrichTaskEventWithSave(ev);
  const t0 = Date.now();
  const attemptBase = {
    saveId: task.saveId,
    source: task.source,
    op: task.op,
    taskId: task.id,
    generationId: task.generationId,
    attempt: task.attempts + 1,
    leaseOwner: task.leaseOwner,
    leaseToken: task.leaseToken,
    cancellationFence: task.cancellationFence,
  };
  void track(
    commitEvent({
      kind: "pipeline.task.attempt",
      ts: t0,
      ...attemptBase,
      phase: "claimed",
      nextRunAt: null,
      deferredReason: null,
      durationMs: null,
      error: null,
    }),
  );
  const activity = downloadActivity.begin(task);
  const stopActivity = () => activity.finish("failed");
  controller.signal.addEventListener("abort", stopActivity, { once: true });
  const heartbeat = setInterval(
    () => {
      void heartbeatTaskLease(task).then((renewed) => {
        if (!renewed) controller.abort();
      });
    },
    Math.max(1000, Math.floor(TASK_LEASE_MS / 3)),
  );
  try {
    if (!(await ingestLeaseStillRunnable(task))) {
      controller.abort();
      ev.outcome = "skipped";
      return;
    }
    const payload = TaskPayloadSchema.parse(task.payload);
    const budget = TASK_WATCHDOG_MS[task.op];
    let watchdogHandle: NodeJS.Timeout | null = null;
    const watchdog = new Promise<never>((_, reject) => {
      watchdogHandle = setTimeout(() => {
        metrics.watchdogTrips++;
        try {
          controller.abort();
        } catch {
          /** An abort listener's throw must not stop the watchdog from rejecting. */
        }
        reject(new WorkerWatchdogError(task.op, budget));
      }, budget);
    });
    try {
      await Promise.race([
        track(
          withSourceTaskLease(leaseToken, () =>
            runAsSaveWorker(task, () =>
              WORKERS[task.op](task.saveId, payload, {
                signal: controller.signal,
                reportActivity: activity.report,
                leaseToken,
                cancellationFence: task.cancellationFence,
                attempt: task.attempts + 1,
                maxAttempts: task.maxAttempts,
              }),
            ),
          ),
        ),
        watchdog,
      ]);
    } finally {
      if (watchdogHandle) clearTimeout(watchdogHandle);
    }
    controller.signal.throwIfAborted();
    const settled = await markDone(task);
    if (!settled) {
      ev.outcome = "skipped";
      return;
    }
    metrics.tasksCompleted++;
    if (requests) {
      noteSuccess(task.source, leaseToken);
      /** A web Save can be a page on this computer, so its download notes the answer itself, with the address. */
      if (task.source !== "web") noteSiteAnswered(t0);
    }
    await maybeFinalizeSave(task.saveId);
    await completeQueueGenerationIfSettled(task.generationId);
    activity.finish("completed");
    ev.outcome = "ok";
    ev.attempts = task.attempts + 1;
  } catch (error) {
    activity.finish("failed");
    const cause = isLibrarySwitchInterrupt(controller.signal.reason)
      ? controller.signal.reason
      : error;
    const result = await handleFailure(task, cause);
    if (result.settled) {
      await completeQueueGenerationIfSettled(task.generationId);
    }
    ev.outcome = result.settled ? result.outcome : "skipped";
    ev.error = toErrorInfo(cause);
    ev.nextRunAt = result.nextRunAt;
    ev.attempts = result.recordedAttempts;
  } finally {
    clearInterval(heartbeat);
    controller.signal.removeEventListener("abort", stopActivity);
    untrackRunningIngest(task.id);
    countRequest(-1);
    inflightByOp[task.op]--;
    inflightGlobal--;
    if (interactive) inflightInteractive--;
    ev.durationMs = Date.now() - t0;
    ev.pipeline = { inflight: inflightGlobal, paused };
    ev.gate = gateForSource(task.source);
    const phase: PipelineTaskAttemptEvent["phase"] =
      ev.outcome === "ok"
        ? "completed"
        : ev.outcome === "deferred"
          ? "deferred"
          : ev.outcome === "blocked"
            ? "blocked"
            : ev.outcome === "dead"
              ? "dead"
              : ev.outcome === "cancelled"
                ? "cancelled"
                : "stale_rejected";
    void track(
      commitEvent({
        kind: "pipeline.task.attempt",
        ts: Date.now(),
        ...attemptBase,
        phase,
        nextRunAt: ev.nextRunAt,
        deferredReason: task.deferredReason,
        durationMs: ev.durationMs,
        error: ev.error,
      }),
    );
    void track(commitEvent(ev));
    if (requests) {
      await endSourceProbe(leaseToken, "open").catch((cause: unknown) =>
        log.warn("[pond pipeline:reconciler] probe release failed", cause),
      );
    }
    if (task.source === "web") {
      await releaseWebHostWaiter(task).catch((cause: unknown) =>
        log.warn(
          "[pond pipeline:reconciler] host waiter release failed",
          cause,
        ),
      );
    }
    kickReconciler();
  }
}

async function releaseIngestForTrashedSaves(
  saveIds: ReadonlyArray<string> | null,
): Promise<void> {
  const db = await getDb();
  const released = releaseTrashedIngestSync(db.$raw, saveIds, Date.now());
  for (const generationId of released.generationIds) {
    await completeQueueGenerationIfSettled(generationId);
  }
  if (released.cancelled > 0) {
    log.info("[pond pipeline:reconciler] stopped trashed ingest", {
      cancelled: released.cancelled,
    });
  }
}

async function resumeIngestForRestoredSaves(
  saveIds: ReadonlyArray<string>,
): Promise<void> {
  if (saveIds.length === 0) return;
  const db = await getDb();
  const resumed = resumeTrashedIngestSync(db.$raw, saveIds, Date.now());
  if (resumed > 0) {
    log.info("[pond pipeline:reconciler] resumed trashed ingest", { resumed });
    kickReconciler();
  }
}

registerTrashIngestHandler(async ({ trashedIds, restoredIds }) => {
  if (trashedIds.length > 0) await releaseIngestForTrashedSaves(trashedIds);
  if (restoredIds.length > 0) await resumeIngestForRestoredSaves(restoredIds);
});
