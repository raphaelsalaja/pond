import { AsyncLocalStorage } from "node:async_hooks";
import { SOURCES } from "@pond/schema/db";
import type {
  Source,
  SourceGateReason,
  SourceGateState,
} from "@pond/schema/db";
import { syncConfigFor } from "@pond/schema/sources";
import type Database from "better-sqlite3";
import { z } from "zod";
import { getDb } from "../../db";
import { SOURCE_TASK_OPS } from "./source-tasks";

const GateRowSchema = z.object({
  state: z.enum(["closed", "open", "half_open", "paused"]),
  reason: z.string().nullable(),
  retryAt: z.number().nullable(),
  probeLeaseToken: z.string().nullable(),
  probeLeaseExpiresAt: z.number().nullable(),
});

const LedgerRowSchema = z.object({
  requestedAt: z.number(),
  permits: z.number(),
});

export interface SourceAdmission {
  admitted: boolean;
  nextRunAt: number;
  reason:
    | "source_budget"
    | "breaker_open"
    | "source_paused"
    | "auth_required"
    | null;
  needsProbe: boolean;
  /** Requests the Source can still make before its hourly or daily budget runs out. */
  permits: number;
}

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const AUTH_STOP_MS = DAY_MS;
/** How soon a task held back by a running probe asks again. A probe can reopen the gate, so its lease says nothing about when to. */
export const PROBE_RECHECK_MS = 30_000;
/** Automatic gate writes leave a pause the user chose alone until they resume it, and a sign-in stop until its backoff ends; a reconnect, a retry, or an explicit source action lifts that one sooner. */
export const KEEPS_EXPLICIT_STOP = `NOT (
  source_gates.state = 'paused'
  AND source_gates.reason = 'manual'
  OR source_gates.state = 'open'
  AND source_gates.reason = 'auth_required'
  AND COALESCE(source_gates.retry_at, 0) > excluded.updated_at
)`;
const taskLease = new AsyncLocalStorage<string>();
/** The part of each budget a walk Pond continues on its own may use; the rest stays free for what you do yourself. */
const CONTINUED_WALK_SHARE = 0.8;
/** A continued walk waits for this many requests, so it doesn't open the site to read one page. */
const CONTINUED_WALK_REQUESTS = 10;
/** One run that reads an Account's lists. */
interface ListWalk {
  /** Pond continued it on its own, so it leaves part of the budget free. */
  continued: boolean;
  running: boolean;
  /** HTTP status of its last request, null when nothing came back, and undefined before the first. */
  answer: number | null | undefined;
}

const listWalk = new AsyncLocalStorage<ListWalk>();

export function createListWalk(continued: boolean): ListWalk {
  return { continued, running: true, answer: undefined };
}

export async function runListWalk<T>(
  walk: ListWalk,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await listWalk.run(walk, run);
  } finally {
    /** Timers the walk leaves behind keep this context, so it ends with the walk. */
    walk.running = false;
  }
}

/** The walk this code is part of. A queued Save started from inside one isn't. */
function currentListWalk(): ListWalk | null {
  const walk = listWalk.getStore();
  return walk?.running && !taskLease.getStore() ? walk : null;
}

/** Called with each answer a Source gives. */
export function noteWalkAnswer(status: number): void {
  const walk = currentListWalk();
  if (walk) walk.answer = status;
}

/**
 * A list's end counts only when the Source answered. When a request fails, some walks go on with what the page
 * already shows and take that for the end, which would mark an unread list as finished.
 */
export function withKnownEnd<
  T extends
    | { ok: true; reachedEnd: boolean; entries: ReadonlyArray<object> }
    | { ok: false },
>(result: T): T | { ok: false; reason: "timeout" } {
  const walk = currentListWalk();
  if (!result.ok || !result.reachedEnd || walk?.answer === undefined) {
    return result;
  }
  const dropped = walk.answer === null;
  const refused = walk.answer !== null && walk.answer >= 400;
  /** A continued walk keeps its place instead of the first posts, which were read before. */
  if (dropped && result.entries.length > 0 && !walk.continued) {
    return { ...result, reachedEnd: false };
  }
  return dropped || (refused && result.entries.length === 0)
    ? { ok: false, reason: "timeout" }
    : result;
}

/** Whether the Source turned down the last request this walk sent. */
export function walkTurnedAway(): boolean {
  const answer = currentListWalk()?.answer;
  return answer === 401 || answer === 403;
}

/** Whether nothing came back for the last request this walk sent, as when the connection drops. */
export function walkUnanswered(): boolean {
  const walk = currentListWalk();
  return walk !== null && (walk.answer ?? null) === null;
}

export function withSourceTaskLease<T>(leaseToken: string, run: () => T): T {
  return taskLease.run(leaseToken, run);
}

export function currentSourceTaskLease(): string | null {
  return taskLease.getStore() ?? null;
}

export function inspectSourceAdmission(
  sqlite: Database.Database,
  source: Source,
  at: number,
  leaseToken?: string,
  share = 1,
): SourceAdmission {
  const gate = GateRowSchema.nullable().parse(
    sqlite
      .prepare(
        `SELECT
          state,
          reason,
          retry_at AS retryAt,
          probe_lease_token AS probeLeaseToken,
          probe_lease_expires_at AS probeLeaseExpiresAt
        FROM source_gates
        WHERE source = ?`,
      )
      .get(source) ?? null,
  );
  if (gate?.state === "paused") {
    return {
      admitted: false,
      nextRunAt: Number.MAX_SAFE_INTEGER,
      reason: "source_paused",
      needsProbe: false,
      permits: 0,
    };
  }
  if (gate?.state === "open" && (gate.retryAt ?? 0) > at) {
    return {
      admitted: false,
      nextRunAt: gate.retryAt ?? at,
      reason:
        gate.reason === "auth_required" ? "auth_required" : "breaker_open",
      needsProbe: false,
      permits: 0,
    };
  }
  if (
    gate?.state === "half_open" &&
    (gate.probeLeaseExpiresAt ?? 0) > at &&
    gate.probeLeaseToken !== leaseToken
  ) {
    return {
      admitted: false,
      nextRunAt: Math.min(
        gate.probeLeaseExpiresAt ?? at,
        at + PROBE_RECHECK_MS,
      ),
      reason: "breaker_open",
      needsProbe: false,
      permits: 0,
    };
  }

  const { rate } = syncConfigFor(source);
  const maxPerHour = Math.floor(rate.maxPerHour * share);
  const maxPerDay = Math.floor(rate.maxPerDay * share);
  const rows = z.array(LedgerRowSchema).parse(
    sqlite
      .prepare(
        `SELECT requested_at AS requestedAt, permits
        FROM source_request_ledger
        WHERE source = ? AND requested_at >= ?
        ORDER BY requested_at ASC`,
      )
      .all(source, at - DAY_MS),
  );
  let hourCount = 0;
  let dayCount = 0;
  let hourRelease = 0;
  let dayRelease = 0;
  for (const row of rows) {
    dayCount += row.permits;
    if (dayRelease === 0) dayRelease = row.requestedAt + DAY_MS;
    if (row.requestedAt >= at - HOUR_MS) {
      hourCount += row.permits;
      if (hourRelease === 0) hourRelease = row.requestedAt + HOUR_MS;
    }
  }
  const budgetRelease = Math.max(
    hourCount >= maxPerHour ? hourRelease : 0,
    dayCount >= maxPerDay ? dayRelease : 0,
  );
  if (budgetRelease > at) {
    return {
      admitted: false,
      nextRunAt: budgetRelease,
      reason: "source_budget",
      needsProbe: false,
      permits: 0,
    };
  }
  return {
    admitted: true,
    nextRunAt: at,
    reason: null,
    needsProbe: gate?.state === "open" || gate?.state === "half_open",
    permits: Math.max(
      0,
      Math.min(maxPerHour - hourCount, maxPerDay - dayCount),
    ),
  };
}

export function claimSourceProbe(
  sqlite: Database.Database,
  source: Source,
  leaseToken: string,
  expiresAt: number,
  at: number,
): boolean {
  const result = sqlite
    .prepare(
      `INSERT INTO source_gates (
        source, state, reason, probe_lease_token, probe_lease_expires_at,
        version, updated_at
      ) VALUES (?, 'half_open', 'transient_failures', ?, ?, 1, ?)
      ON CONFLICT(source) DO UPDATE SET
        state = 'half_open',
        probe_lease_token = excluded.probe_lease_token,
        probe_lease_expires_at = excluded.probe_lease_expires_at,
        version = source_gates.version + 1,
        updated_at = excluded.updated_at
      WHERE
        source_gates.state = 'open'
        AND COALESCE(source_gates.retry_at, 0) <= ?
        OR source_gates.state = 'half_open'
        AND COALESCE(source_gates.probe_lease_expires_at, 0) <= ?`,
    )
    .run(source, leaseToken, expiresAt, at, at, at);
  return result.changes === 1;
}

/**
 * Settles a gate its probe left half-open: `closed` when the site answered, `open` when the next task should probe.
 * A gate the probe's own result already moved stays as it is. A null lease ends every probe a stopped Pond left behind.
 */
export async function endSourceProbe(
  leaseToken: string | null,
  state: "closed" | "open",
): Promise<void> {
  const db = await getDb();
  db.$raw
    .prepare(
      `UPDATE source_gates
      SET
        state = @state,
        reason = CASE WHEN @state = 'closed' THEN NULL ELSE reason END,
        retry_at = CASE WHEN @state = 'closed' THEN NULL ELSE retry_at END,
        probe_lease_token = NULL,
        probe_lease_expires_at = NULL,
        version = version + 1,
        updated_at = @at
      WHERE
        state = 'half_open'
        AND (@leaseToken IS NULL OR probe_lease_token = @leaseToken)`,
    )
    .run({ state, leaseToken, at: Date.now() });
}

/** Makes a pause that failures since `since` caused due now, so the next task probes the Source. */
export function endFailurePausesSync(
  sqlite: Database.Database,
  since: number,
  at: number,
): Array<Source> {
  return z.array(z.enum(SOURCES)).parse(
    sqlite
      .prepare(
        `UPDATE source_gates
        SET retry_at = @at, version = version + 1, updated_at = @at
        WHERE
          state = 'open'
          AND reason = 'transient_failures'
          AND retry_at > @at
          AND updated_at >= @since
        RETURNING source`,
      )
      .pluck()
      .all({ since, at }),
  );
}

export async function recordSourceRequest(
  source: Source,
  taskId?: string,
  generationId?: string | null,
): Promise<SourceAdmission> {
  const db = await getDb();
  const at = Date.now();
  const lease = taskLease.getStore();
  const walk = currentListWalk();
  const share = walk?.continued ? CONTINUED_WALK_SHARE : 1;
  const admission = db.$raw
    .transaction(() => {
      const admission = inspectSourceAdmission(
        db.$raw,
        source,
        at,
        lease,
        share,
      );
      if (!admission.admitted) return admission;
      db.$raw
        .prepare(
          `INSERT INTO source_request_ledger (
            source, requested_at, permits, task_id, generation_id
          ) VALUES (?, ?, 1, ?, ?)`,
        )
        .run(source, at, taskId ?? null, generationId ?? null);
      db.$raw
        .prepare("DELETE FROM source_request_ledger WHERE requested_at < ?")
        .run(at - DAY_MS);
      return admission;
    })
    .immediate();
  if (walk && admission.admitted) walk.answer = null;
  return admission;
}

/** When the Source next has room for a continued walk, as its request history stands now. */
export async function continuedWalkRoomAt(source: Source): Promise<number> {
  const db = await getDb();
  const at = Date.now();
  const { rate } = syncConfigFor(source);
  const sent = z.array(z.number()).parse(
    db.$raw
      .prepare(
        `SELECT requested_at FROM source_request_ledger
        WHERE source = ? AND requested_at >= ?
        ORDER BY requested_at ASC`,
      )
      .pluck()
      .all(source, at - DAY_MS),
  );
  let roomAt = at;
  for (const [windowMs, max] of [
    [HOUR_MS, rate.maxPerHour],
    [DAY_MS, rate.maxPerDay],
  ] as const) {
    const allowed =
      Math.floor(max * CONTINUED_WALK_SHARE) - CONTINUED_WALK_REQUESTS;
    const recent = sent.filter((sentAt) => sentAt >= at - windowMs);
    /** Once this request leaves the window, only `allowed` are left in it. */
    const last = recent.at(-allowed - 1);
    if (last !== undefined) roomAt = Math.max(roomAt, last + windowMs + 1);
  }
  return roomAt;
}

export async function transitionSourceGate(input: {
  source: Source;
  state: SourceGateState;
  reason: SourceGateReason | null;
  retryAt: number | null;
  resetFailures?: boolean;
  overrideStop?: boolean;
}): Promise<void> {
  const db = await getDb();
  const at = Date.now();
  db.$raw
    .prepare(
      `INSERT INTO source_gates (
        source, state, reason, retry_at, failure_count,
        failure_window_started_at, version, updated_at
      ) VALUES (?, ?, ?, ?, 0, NULL, 1, ?)
      ON CONFLICT(source) DO UPDATE SET
        state = excluded.state,
        reason = excluded.reason,
        retry_at = excluded.retry_at,
        probe_lease_token = NULL,
        probe_lease_expires_at = NULL,
        failure_count = CASE WHEN ? THEN 0 ELSE source_gates.failure_count END,
        failure_window_started_at = CASE
          WHEN ? THEN NULL
          ELSE source_gates.failure_window_started_at
        END,
        version = source_gates.version + 1,
        updated_at = excluded.updated_at
      WHERE ? OR ${KEEPS_EXPLICIT_STOP}`,
    )
    .run(
      input.source,
      input.state,
      input.reason,
      input.retryAt,
      at,
      input.resetFailures ? 1 : 0,
      input.resetFailures ? 1 : 0,
      input.overrideStop ? 1 : 0,
    );
}

/** False when the stop was already open, so only the first failure flags the Account. */
function openAuthStopSync(
  sqlite: Database.Database,
  source: Source,
  at: number,
): boolean {
  const retryAt = at + AUTH_STOP_MS;
  const opened = sqlite
    .prepare(
      `INSERT INTO source_gates (
        source, state, reason, retry_at, failure_count,
        failure_window_started_at, version, updated_at
      ) VALUES (?, 'open', 'auth_required', ?, 0, NULL, 1, ?)
      ON CONFLICT(source) DO UPDATE SET
        state = 'open',
        reason = 'auth_required',
        retry_at = excluded.retry_at,
        probe_lease_token = NULL,
        probe_lease_expires_at = NULL,
        failure_count = 0,
        failure_window_started_at = NULL,
        version = source_gates.version + 1,
        updated_at = excluded.updated_at
      WHERE ${KEEPS_EXPLICIT_STOP}`,
    )
    .run(source, retryAt, at);
  sqlite
    .prepare(
      `UPDATE tasks
      SET
        status = 'deferred',
        deferred_reason = 'auth_required',
        next_run_at = ?,
        updated_at = ?
      WHERE
        source = ?
        AND op IN (SELECT value FROM json_each(?))
        AND (
          status = 'pending'
          OR status = 'deferred'
          AND COALESCE(deferred_reason, '') != 'queue_paused'
        )`,
    )
    .run(retryAt, at, source, JSON.stringify(SOURCE_TASK_OPS));
  return opened.changes === 1;
}

export function liftAuthStopSync(
  sqlite: Database.Database,
  source: Source,
  at: number,
): void {
  sqlite
    .prepare(
      `UPDATE source_gates
      SET
        state = 'closed',
        reason = NULL,
        retry_at = NULL,
        probe_lease_token = NULL,
        probe_lease_expires_at = NULL,
        failure_count = 0,
        failure_window_started_at = NULL,
        version = version + 1,
        updated_at = ?
      WHERE source = ? AND reason = 'auth_required'`,
    )
    .run(at, source);
  sqlite
    .prepare(
      `UPDATE tasks
      SET
        status = 'pending',
        deferred_reason = NULL,
        next_run_at = ?,
        updated_at = ?
      WHERE
        source = ?
        AND status = 'deferred'
        AND deferred_reason = 'auth_required'`,
    )
    .run(at, at, source);
}

/** Sources the user paused in the open Library. */
export function manuallyPausedSourcesSync(
  sqlite: Database.Database,
): Array<Source> {
  return z
    .array(z.object({ source: z.enum(SOURCES) }))
    .parse(
      sqlite
        .prepare(
          `SELECT source FROM source_gates
          WHERE state = 'paused' AND reason = 'manual'`,
        )
        .all(),
    )
    .map((row) => row.source);
}

/** A pause parks work with no date to retry at, so resuming has to wake it. */
export function wakePausedTasksSync(
  sqlite: Database.Database,
  at: number,
  source: Source | null = null,
): void {
  sqlite
    .prepare(
      `UPDATE tasks
      SET
        status = 'pending',
        deferred_reason = NULL,
        next_run_at = @at,
        updated_at = @at
      WHERE
        status = 'deferred'
        AND deferred_reason = 'source_paused'
        AND (@source IS NULL OR source = @source)`,
    )
    .run({ at, source });
}

export async function stopSourceForSignIn(source: Source): Promise<boolean> {
  const db = await getDb();
  return db.$raw
    .transaction(() => openAuthStopSync(db.$raw, source, Date.now()))
    .immediate();
}

export async function liftSourceAuthStop(source: Source): Promise<void> {
  const db = await getDb();
  db.$raw
    .transaction(() => liftAuthStopSync(db.$raw, source, Date.now()))
    .immediate();
}

export async function sourceNeedsSignIn(source: Source): Promise<boolean> {
  const db = await getDb();
  return (
    db.$raw
      .prepare(
        `SELECT 1 FROM source_gates
        WHERE
          source = ?
          AND state = 'open'
          AND reason = 'auth_required'
          AND COALESCE(retry_at, 0) > ?`,
      )
      .get(source, Date.now()) !== undefined
  );
}

/** Requests that started before the gate opened can still succeed, so only the probe's success closes it. */
export async function noteDurableSourceSuccess(
  source: Source,
  leaseToken: string | null,
): Promise<void> {
  const db = await getDb();
  db.$raw
    .prepare(
      `UPDATE source_gates
      SET
        state = 'closed',
        reason = NULL,
        retry_at = NULL,
        probe_lease_token = NULL,
        probe_lease_expires_at = NULL,
        failure_count = 0,
        failure_window_started_at = NULL,
        version = version + 1,
        updated_at = ?
      WHERE
        source = ?
        AND (
          state = 'closed'
          OR state = 'half_open' AND probe_lease_token = ?
        )`,
    )
    .run(Date.now(), source, leaseToken);
}

/** A failed probe reopens the gate at once; any other failure only counts while the gate is closed. */
export async function noteDurableSourceFailure(
  source: Source,
  leaseToken: string | null,
  input: {
    threshold: number;
    windowMs: number;
    openMs: number;
  },
): Promise<void> {
  const db = await getDb();
  const at = Date.now();
  db.$raw
    .transaction(() => {
      const row = z
        .object({
          state: z.string(),
          probeLeaseToken: z.string().nullable(),
          failureCount: z.number(),
          failureWindowStartedAt: z.number().nullable(),
        })
        .nullable()
        .parse(
          db.$raw
            .prepare(
              `SELECT
                state,
                probe_lease_token AS probeLeaseToken,
                failure_count AS failureCount,
                failure_window_started_at AS failureWindowStartedAt
              FROM source_gates
              WHERE source = ?`,
            )
            .get(source) ?? null,
        );
      const probeFailed =
        row?.state === "half_open" && row.probeLeaseToken === leaseToken;
      if (row !== null && row.state !== "closed" && !probeFailed) return;
      const inWindow =
        row !== null &&
        row.failureWindowStartedAt !== null &&
        at - row.failureWindowStartedAt <= input.windowMs;
      const count = inWindow ? row.failureCount + 1 : 1;
      const startedAt = inWindow ? row.failureWindowStartedAt : at;
      const shouldOpen = probeFailed || count >= input.threshold;
      db.$raw
        .prepare(
          `INSERT INTO source_gates (
            source, state, reason, retry_at, failure_count,
            failure_window_started_at, version, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)
          ON CONFLICT(source) DO UPDATE SET
            state = excluded.state,
            reason = excluded.reason,
            retry_at = excluded.retry_at,
            failure_count = excluded.failure_count,
            failure_window_started_at = excluded.failure_window_started_at,
            probe_lease_token = NULL,
            probe_lease_expires_at = NULL,
            version = source_gates.version + 1,
            updated_at = excluded.updated_at`,
        )
        .run(
          source,
          shouldOpen ? "open" : "closed",
          shouldOpen ? "transient_failures" : null,
          shouldOpen ? at + input.openMs : null,
          shouldOpen ? 0 : count,
          shouldOpen ? null : startedAt,
          at,
        );
    })
    .immediate();
}
