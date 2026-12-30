import { setImmediate as nextTurn } from "node:timers/promises";
import type { Source } from "@pond/schema/db";
import { saves } from "@pond/schema/db";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import log from "electron-log/main.js";
import { getDb } from "../../db";
import type { Db } from "../../db";
import { GLOBAL_POOL_CAP } from "./harvest-window";
import { refreshSave } from "./index";
import type { RefreshOutcome } from "./index";

export interface RefreshBackfillOptions {
  source?: Source | null;
  onlyMissing?: boolean;
  overwrite?: boolean;
}

interface RefreshBackfillStatus {
  state: "idle" | "running" | "done" | "error" | "cancelled";
  total: number;
  current: number;
  succeeded: number;
  failed: number;
  authRequired: Array<Source>;
  startedAt: string | null;
  finishedAt: string | null;
  options: RefreshBackfillOptions;
  message?: string;
}

/** What a backfill works with. Its index is read once, when it starts, and it stops if that index closes. */
export interface RefreshBackfillDeps {
  getDb: () => Promise<Db>;
  refreshSave: (
    id: string,
    options: { overwrite?: boolean },
  ) => Promise<RefreshOutcome>;
}

const defaultDeps: RefreshBackfillDeps = { getDb, refreshSave };

let inFlight: AbortController | null = null;
let lastStatus: RefreshBackfillStatus = idleStatus({});

function idleStatus(options: RefreshBackfillOptions): RefreshBackfillStatus {
  return {
    state: "idle",
    total: 0,
    current: 0,
    succeeded: 0,
    failed: 0,
    authRequired: [],
    startedAt: null,
    finishedAt: null,
    options,
  };
}

function emit(next: RefreshBackfillStatus): void {
  lastStatus = next;
}

type RefreshBackfillStartResult =
  | { ok: true; total: number }
  | { ok: false; reason: "already_running" | "no_saves" };

export async function startRefreshBackfill(
  opts: RefreshBackfillOptions = {},
  deps: RefreshBackfillDeps = defaultDeps,
): Promise<RefreshBackfillStartResult> {
  if (inFlight) {
    return { ok: false as const, reason: "already_running" as const };
  }

  const db = await deps.getDb();
  const ids = await pickIdsForBackfill(db, opts);
  if (ids.length === 0) {
    emit({
      ...idleStatus(opts),
      state: "done",
      finishedAt: new Date().toISOString(),
      message: "No saves matched the filter.",
    });
    return { ok: false as const, reason: "no_saves" as const };
  }

  const controller = new AbortController();
  inFlight = controller;

  const start: RefreshBackfillStatus = {
    state: "running",
    total: ids.length,
    current: 0,
    succeeded: 0,
    failed: 0,
    authRequired: [],
    startedAt: new Date().toISOString(),
    finishedAt: null,
    options: opts,
    message: `Refreshing ${ids.length} save${ids.length === 1 ? "" : "s"}`,
  };
  emit(start);

  /** Another Library opened. Its Saves are not the ones this backfill listed. */
  const stopped = () => controller.signal.aborted || !db.$raw.open;
  void runWorker(ids, stopped, opts, deps.refreshSave).finally(() => {
    inFlight = null;
  });

  return { ok: true as const, total: ids.length };
}

export function cancelRefreshBackfill(): void {
  if (!inFlight) return;
  inFlight.abort();
}

async function runWorker(
  ids: Array<string>,
  stopped: () => boolean,
  opts: RefreshBackfillOptions,
  refresh: RefreshBackfillDeps["refreshSave"],
): Promise<void> {
  let succeeded = 0;
  let failed = 0;
  const authRequired = new Set<Source>();
  let current = 0;

  for (let i = 0; i < ids.length; i += GLOBAL_POOL_CAP) {
    /**
     * Queueing a Save again waits on nothing, so without this the whole Library is one stretch
     * of work and the app answers nothing until the last Save: 4.5 s at 3,000 Saves.
     */
    if (i > 0) await nextTurn();
    if (stopped()) break;
    const batch = ids.slice(i, i + GLOBAL_POOL_CAP);
    const outcomes = await Promise.all(
      batch.map(async (id): Promise<RefreshOutcome> => {
        try {
          return await refresh(id, { overwrite: opts.overwrite });
        } catch (error) {
          log.warn("[pond refresh-backfill] refreshSave threw", id, error);
          return { ok: false, reason: "internal_error" };
        }
      }),
    );

    for (const outcome of outcomes) {
      current += 1;
      if (outcome.ok) {
        succeeded += 1;
      } else {
        failed += 1;
      }
    }

    emit({
      state: "running",
      total: ids.length,
      current,
      succeeded,
      failed,
      authRequired: [...authRequired],
      startedAt: lastStatus.startedAt,
      finishedAt: null,
      options: opts,
      message: messageForProgress(
        current,
        ids.length,
        succeeded,
        failed,
        authRequired,
      ),
    });
  }

  const finishedAt = new Date().toISOString();
  emit({
    state: stopped() ? "cancelled" : "done",
    total: ids.length,
    current,
    succeeded,
    failed,
    authRequired: [...authRequired],
    startedAt: lastStatus.startedAt,
    finishedAt,
    options: opts,
    message: messageForFinish(
      stopped(),
      current,
      succeeded,
      failed,
      authRequired,
    ),
  });
}

function messageForProgress(
  current: number,
  total: number,
  ok: number,
  fail: number,
  auth: Set<Source>,
): string {
  const parts = [`${current}/${total}`, `${ok} ok`];
  if (fail > 0) parts.push(`${fail} failed`);
  if (auth.size > 0) parts.push(`${auth.size} need sign-in`);
  return parts.join(" · ");
}

function messageForFinish(
  cancelled: boolean,
  current: number,
  ok: number,
  fail: number,
  auth: Set<Source>,
): string {
  const head = cancelled
    ? `Cancelled at ${current}.`
    : `Refreshed ${current} save${current === 1 ? "" : "s"}.`;
  const tail: Array<string> = [];
  if (ok > 0) {
    tail.push(`${ok} updated`);
  }
  if (fail > 0) {
    tail.push(`${fail} failed`);
  }
  if (auth.size > 0) {
    const list = [...auth].sort().join(", ");
    tail.push(`needs sign-in: ${list}`);
  }
  return tail.length > 0 ? `${head} ${tail.join(" · ")}` : head;
}

async function pickIdsForBackfill(
  db: Db,
  opts: RefreshBackfillOptions,
): Promise<Array<string>> {
  const conds = [isNull(saves.deletedAt)];
  if (opts.source) {
    conds.push(eq(saves.source, opts.source));
  }
  if (opts.onlyMissing) {
    const missing = or(
      isNull(saves.mediaUrl),
      isNull(saves.title),
      isNull(saves.description),
    );
    if (missing) conds.push(missing);
  }
  const rows = await db
    .select({ id: saves.id })
    .from(saves)
    .where(and(...conds))
    .orderBy(asc(saves.savedAt));
  return rows.map((r) => r.id);
}
