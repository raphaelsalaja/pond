import { OPS, queueGenerations, saves, tasks } from "@pond/schema/db";
import type { Op, Source, Task } from "@pond/schema/db";
import type { PipelineTaskEvent } from "@pond/schema/events";
import { sourceLabel } from "@pond/schema/sources";
import { and, eq, exists, inArray, isNull, notExists, or } from "drizzle-orm";
import { net } from "electron";
import log from "electron-log/main.js";
import { getDb } from "../../db";
import { commitSaveIngestEvent, toErrorInfo } from "../../lib/wide-event";
import { persistSave } from "../persist-save";
import { listAccountsForSource, patchAccountSync } from "../sync/accounts";
import { emit } from "../sync/sync-status";
import {
  AuthRequiredError,
  ChallengedError,
  RateLimitedError,
  SaveTransientError,
  SourceBusyError,
  TerminalError,
  TransientError,
} from "./extractors/errors";
import { retryKeepsSaveComplete } from "./queue-generations";
import {
  noteSuccess,
  noteTransientFailure,
  setSourceCooldown,
  snapshotSourceGate,
} from "./rate-governor";
import {
  metrics,
  NON_FATAL_OPS,
  WorkerWatchdogError,
} from "./reconciler-config";
import type { DueTask, LibrarySwitchInterrupt } from "./reconciler-config";
import { failedOffline } from "./reconnect";
import { classifyError } from "./retry-policy";
import { endSourceProbe, stopSourceForSignIn } from "./source-admission";
import { isSourceTask } from "./source-tasks";
import { holdWebHostSync } from "./web-host-slots";
import { FinalizeIncompleteError } from "./workers/finalize";

/** Abort reasons are untyped, so the interrupt is recognised by its name. */
export function isLibrarySwitchInterrupt(
  cause: unknown,
): cause is LibrarySwitchInterrupt {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "name" in cause &&
    cause.name === "LibrarySwitchInterrupt"
  );
}

export async function enrichTaskEventWithSave(
  ev: PipelineTaskEvent,
): Promise<void> {
  try {
    const db = await getDb();
    const row = db
      .select({
        sourceId: saves.sourceId,
        url: saves.url,
      })
      .from(saves)
      .where(eq(saves.id, ev.saveId))
      .get();
    if (row) {
      ev.sourceId = row.sourceId ?? null;
      ev.url = row.url ?? null;
    }
  } catch (error) {
    log.warn("[pond pipeline] task event enrichment failed", ev.saveId, error);
  }
}

export function gateForSource(source: Source): PipelineTaskEvent["gate"] {
  const snap = snapshotSourceGate();
  const hit = snap.find((e) => e.source === source);
  return hit ? { reason: hit.reason, until: hit.until } : null;
}

function leaseGuard(task: Task) {
  if (!task.leaseToken) return;
  return and(
    eq(tasks.id, task.id),
    eq(tasks.status, "running"),
    eq(tasks.leaseToken, task.leaseToken),
    eq(tasks.cancellationFence, task.cancellationFence),
  );
}

export async function markDone(task: Task): Promise<boolean> {
  const guard = leaseGuard(task);
  if (!guard) return false;
  const db = await getDb();
  const result = db
    .update(tasks)
    .set({
      status: "done",
      attempts: task.attempts + 1,
      lastError: null,
      leaseOwner: null,
      leaseToken: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
      completedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(guard)
    .run();
  return result.changes === 1;
}

/** Rate limits never use up an attempt, so a retry of a Save that was already complete stops waiting on them after this long. */
const REOPENED_RATE_LIMIT_MS = 3 * 24 * 60 * 60_000;

export interface FailureResult {
  outcome: "deferred" | "blocked" | "failed" | "dead";
  nextRunAt: number | null;
  recordedAttempts: number;
  settled: boolean;
}

/**
 * A failure only one Save has, such as a missed secondary field or a post
 * page with nothing readable on it, says nothing about source health.
 * Counting it lets a handful of such saves trip the breaker and park every
 * other save for the same source.
 */
export function countsTowardSourceBreaker(cause: unknown): boolean {
  if (cause instanceof SaveTransientError) return false;
  if (cause instanceof ChallengedError) return false;
  return (
    cause instanceof TransientError || cause instanceof WorkerWatchdogError
  );
}

export async function handleFailure(
  task: DueTask,
  cause: unknown,
  isOnline = () => net.isOnline(),
): Promise<FailureResult> {
  const guard = leaseGuard(task);
  if (!guard) {
    return {
      outcome: "deferred",
      nextRunAt: null,
      recordedAttempts: task.attempts,
      settled: false,
    };
  }
  if (isLibrarySwitchInterrupt(cause)) {
    const db = await getDb();
    const now = new Date();
    const result = db
      .update(tasks)
      .set({
        status: "pending",
        deferredReason: null,
        nextRunAt: now,
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        startedAt: null,
        updatedAt: now,
      })
      .where(guard)
      .run();
    return {
      outcome: "deferred",
      nextRunAt: now.getTime(),
      recordedAttempts: task.attempts,
      settled: result.changes === 1,
    };
  }
  if (cause instanceof FinalizeIncompleteError) {
    const db = await getDb();
    const nextRun = new Date(Date.now() + 30_000);
    const result = db
      .update(tasks)
      .set({
        status: "deferred",
        deferredReason: "retry_backoff",
        nextRunAt: nextRun,
        lastError: cause.message,
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        updatedAt: new Date(),
      })
      .where(guard)
      .run();
    return {
      outcome: "deferred",
      nextRunAt: nextRun.getTime(),
      recordedAttempts: task.attempts,
      settled: result.changes === 1,
    };
  }

  if (isSourceTask(task.op)) {
    const source = task.source;
    const cooldownMs =
      cause instanceof RateLimitedError && !(cause instanceof SourceBusyError)
        ? (cause.retryAfterSec ?? 60) * 1000
        : null;
    if (cause instanceof AuthRequiredError) {
      if (await stopSourceForSignIn(source)) {
        log.warn(
          `[pond pipeline] ${source} needs sign-in; parked its queued requests`,
        );
        try {
          await markSignInNeeded(source, task.saveId);
        } catch (error) {
          log.warn("[pond pipeline] sign-in status update failed", error);
        }
      }
    } else if (
      source === "web" &&
      (!countsTowardSourceBreaker(cause) || isOnline())
    ) {
      /** One site that is down or limits Pond says nothing about the others. Offline they all fail, so the breaker below still saves their attempts. */
      if (cooldownMs !== null) {
        const { $raw } = await getDb();
        holdWebHostSync($raw, task.saveId, Date.now(), cooldownMs);
      }
      /** Ends a pause from an earlier outage if this was its probe. */
      noteSuccess(source, task.leaseToken);
    } else if (cooldownMs !== null) {
      setSourceCooldown(source, cooldownMs);
    } else if (countsTowardSourceBreaker(cause)) {
      noteTransientFailure(source, task.leaseToken);
    } else if (cause instanceof TerminalError) {
      /** The site answered, if only to say the post is gone, so a probe has shown that it works. */
      await endSourceProbe(task.leaseToken, "closed");
    }
  }

  const decision = classifyError(cause, {
    attempts: task.attempts,
    maxAttempts: task.maxAttempts,
    offline: failedOffline(task.op, cause),
  });
  if (
    cause instanceof RateLimitedError &&
    (await retryKeepsSaveComplete(
      task.saveId,
      task.op,
      Date.now() - REOPENED_RATE_LIMIT_MS,
    ))
  ) {
    decision.status = "dead";
    decision.deferredReason = null;
  }
  if (decision.status === "blocked") metrics.tasksBlocked++;
  const db = await getDb();

  const nonFatalTerminal =
    decision.status === "dead" && NON_FATAL_OPS.has(task.op);
  if (nonFatalTerminal) {
    metrics.tasksFailed++;
    const result = db
      .update(tasks)
      .set({
        status: "done",
        attempts: task.attempts + 1,
        nextRunAt: decision.nextRunAt,
        lastError: decision.lastError,
        leaseOwner: null,
        leaseToken: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(guard)
      .run();
    if (result.changes === 1) await maybeFinalizeSave(task.saveId);
    return {
      outcome: "failed",
      nextRunAt: decision.nextRunAt.getTime(),
      recordedAttempts: task.attempts + 1,
      settled: result.changes === 1,
    };
  }

  const result = db
    .update(tasks)
    .set({
      status: decision.status,
      attempts: decision.recordAttempt ? task.attempts + 1 : task.attempts,
      nextRunAt: decision.nextRunAt,
      lastError: decision.lastError,
      deferredReason: decision.deferredReason,
      leaseOwner: null,
      leaseToken: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
      failedAt: decision.status === "dead" ? new Date() : null,
      completedAt: decision.status === "dead" ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(guard)
    .run();

  const recordedAttempts = decision.recordAttempt
    ? task.attempts + 1
    : task.attempts;
  if (result.changes !== 1) {
    return {
      outcome: "deferred",
      nextRunAt: null,
      recordedAttempts: task.attempts,
      settled: false,
    };
  }
  /* A harvest that needs a sign-in waits a day. A refreshed save, or a capture that already has files, should not look like it is still saving in the meantime. */
  if (decision.status === "blocked" && task.op === "harvest_metadata") {
    const current = db
      .select({ status: saves.status, files: saves.files })
      .from(saves)
      .where(eq(saves.id, task.saveId))
      .get();
    const generation = task.generationId
      ? db
          .select({ kind: queueGenerations.kind })
          .from(queueGenerations)
          .where(eq(queueGenerations.id, task.generationId))
          .get()
      : undefined;
    const refresh = generation?.kind === "refresh";
    if (
      current?.status === "ingesting" &&
      (refresh || (current.files?.length ?? 0) > 0)
    ) {
      /* The renderer tells the user to sign in only when the block came from a refresh they asked for. */
      await persistSave(
        task.saveId,
        { status: "complete", ingestCompletedAt: new Date() },
        {
          actorReason: refresh
            ? "pipeline:refresh-blocked"
            : "pipeline:blocked-keep-files",
        },
      );
    }
  }
  if (decision.status === "dead") {
    metrics.tasksFailed++;
    const current = db
      .select({ status: saves.status })
      .from(saves)
      .where(eq(saves.id, task.saveId))
      .get();
    if (current?.status === "ingesting") {
      await failSave(task.saveId, task.op);
    }
    if (current?.status === "ingesting") {
      void commitSaveIngestEvent(task.saveId, {
        outcome: "failed",
        failedOp: task.op,
        error: toErrorInfo(cause),
      });
    }
  }
  return {
    outcome:
      decision.status === "dead"
        ? "dead"
        : decision.status === "blocked"
          ? "blocked"
          : "deferred",
    nextRunAt: decision.nextRunAt.getTime(),
    recordedAttempts,
    settled: true,
  };
}

async function failSave(saveId: string, failedOp: Op): Promise<void> {
  const keepComplete = await retryKeepsSaveComplete(saveId, failedOp);
  await persistSave(
    saveId,
    keepComplete
      ? { status: "complete", ingestCompletedAt: new Date() }
      : { status: "failed" },
    {
      actorReason: keepComplete
        ? "pipeline:failed-keep-files"
        : "pipeline:failed",
    },
  );
  const db = await getDb();
  db.update(tasks)
    .set({
      status: "dead",
      lastError: `blocked by failed ${failedOp}`,
      failedAt: new Date(),
      completedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tasks.saveId, saveId),
        inArray(tasks.status, ["pending", "deferred"]),
      ),
    )
    .run();
  metrics.cascadeEvents += 1;
}

async function markSignInNeeded(source: Source, saveId: string): Promise<void> {
  const db = await getDb();
  const owner = db
    .select({ accountId: saves.accountId })
    .from(saves)
    .where(eq(saves.id, saveId))
    .get()?.accountId;
  const accounts = await listAccountsForSource(source);
  /** Matches partitionForIngest: a Save without its own Account harvests through the source's first Account. */
  const account =
    accounts.find((candidate) => candidate.id === owner) ?? accounts[0];
  if (!account) return;
  await patchAccountSync(account.id, { lastError: "auth_required" });
  emit({
    accountId: account.id,
    source,
    state: "auth_required",
    message: `Sign in to ${sourceLabel(source)} again to resume downloads.`,
    lastError: "auth_required",
  });
}

export async function maybeFinalizeSave(saveId: string): Promise<void> {
  const db = await getDb();
  const save = db
    .select({ status: saves.status })
    .from(saves)
    .where(eq(saves.id, saveId))
    .get();
  if (save?.status !== "ingesting") return;
  const rows = db
    .select({ status: tasks.status })
    .from(tasks)
    .where(eq(tasks.saveId, saveId))
    .all();
  if (rows.length === 0) return;
  const allDone = rows.every((t) => t.status === "done");
  if (!allDone) return;
  await persistSave(
    saveId,
    { status: "complete", ingestCompletedAt: new Date() },
    { actorReason: "pipeline:tasks-complete" },
  );
}

/**
 * A task settles before its Save does, so a crash between the two leaves the Save ingesting with nothing left to run.
 * This finishes the settlement: complete when every task is done, `failSave` when a dead task blocks the rest.
 */
export async function sweepSettledIngestingSaves(): Promise<void> {
  const db = await getDb();
  const tasksIn = (...statuses: Array<Task["status"]>) =>
    db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.saveId, saves.id), inArray(tasks.status, statuses)));
  const candidates = db
    .select({ id: saves.id })
    .from(saves)
    .where(
      and(
        eq(saves.status, "ingesting"),
        isNull(saves.deletedAt),
        notExists(tasksIn("running")),
        or(
          exists(tasksIn("dead")),
          and(
            exists(tasksIn("done")),
            notExists(tasksIn("pending", "deferred", "blocked", "cancelled")),
          ),
        ),
      ),
    )
    .all();
  for (const { id } of candidates) {
    try {
      const unfinished = db
        .select({ op: tasks.op, status: tasks.status })
        .from(tasks)
        .where(
          and(
            eq(tasks.saveId, id),
            inArray(tasks.status, [
              "pending",
              "deferred",
              "running",
              "blocked",
              "dead",
            ]),
          ),
        )
        .all();
      /** Tasks run in `OPS` order, so work ahead of a dead task can still run. */
      const next = OPS.flatMap((op) =>
        unfinished.filter((task) => task.op === op),
      )[0];
      if (!next) await maybeFinalizeSave(id);
      else if (next.status === "dead") await failSave(id, next.op);
      else continue;
      log.info("[pond pipeline:reconciler] settled interrupted save", {
        saveId: id,
        failedOp: next?.op ?? null,
      });
    } catch (error) {
      log.warn("[pond pipeline:reconciler] save settlement failed", id, error);
    }
  }
}
