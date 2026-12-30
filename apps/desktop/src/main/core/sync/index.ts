import type {
  ConnectedAccount,
  Source,
  SourceSyncPrefs,
  SyncContinuation,
} from "@pond/schema/db";
import type { SyncRunEvent } from "@pond/schema/events";
import { sourceLabel } from "@pond/schema/sources";
import log from "electron-log/main.js";
import { isSourceFetchDue } from "../../../shared/sync-schedule";
import { commitEvent, startSyncEvent, toErrorInfo } from "../../lib/wide-event";
import { isMymindConnecting } from "../mymind/connect";
import { isAllPaused, isSourcePausedByUser } from "../pipeline/rate-governor";
import {
  createListWalk,
  liftSourceAuthStop,
  runListWalk,
  sourceNeedsSignIn,
} from "../pipeline/source-admission";
import { getPrefs } from "../prefs";
import { isAccountConnected } from "../refresh/harvest-window";
import { isSyncBlockedByStorageGuard } from "../storage-watcher";
import { watchNow } from "../watch/run";
import { ensureAccountHandle } from "./account-key";
import {
  getAccount,
  getAccountSync,
  listAccounts,
  listAccountsForSource,
  patchAccountSync,
} from "./accounts";
import { retryContinuation } from "./continuation";
import { isImportPending } from "./import-scope";
import { LIST_HARVEST_SOURCES, syncListSource } from "./run-list";
import { syncThreads } from "./run-threads";
import { syncTwitter } from "./run-twitter";
import {
  allSyncsCancelledSince,
  cancelSync,
  emit,
  inFlight,
  skipsPausedSource,
} from "./sync-status";
import type { SyncTrigger } from "./sync-status";
import { listWatches } from "./watches";

export { getAccountSync } from "./accounts";
export {
  isSyncing,
  type SyncStatusUpdate,
  subscribeToSyncStatus,
} from "./sync-status";

const IMPORT_PENDING_MESSAGE = "Choose what to import to start syncing.";

interface SyncOptions {
  trigger?: Exclude<SyncTrigger, "continue">;
  maxItems?: number;
  forceFull?: boolean;
  /** Set by the cron, which then runs only sources whose schedule is due. */
  globalDue?: boolean;
}

interface AccountSyncOptions extends Omit<SyncOptions, "trigger"> {
  trigger?: SyncTrigger;
}

/** A failed run doesn't move `lastSyncedAt`, so this keeps a per-source interval from retrying every tick. */
const lastScheduledAt = new Map<string, number>();

const SYNC_WATCHDOG_MS = {
  mymind: 20 * 60_000,
  twitter: 30 * 60_000,
  youtube: 20 * 60_000,
  cosmos: 20 * 60_000,
  arena: 20 * 60_000,
  pinterest: 20 * 60_000,
  instagram: 20 * 60_000,
  tiktok: 20 * 60_000,
  reddit: 20 * 60_000,
  threads: 20 * 60_000,
  github: 20 * 60_000,
  substack: 20 * 60_000,
  tumblr: 20 * 60_000,
  savee: 20 * 60_000,
  behance: 30 * 60_000,
  vimeo: 30 * 60_000,
  dribbble: 30 * 60_000,
  unsplash: 20 * 60_000,
  bluesky: 20 * 60_000,
  marked: 20 * 60_000,
  linkedin: 20 * 60_000,
  facebook: 20 * 60_000,
  web: 20 * 60_000,
  local: 20 * 60_000,
} satisfies Record<Source, number>;

const SYNCABLE_SOURCES: ReadonlySet<Source> = new Set<Source>([
  "mymind",
  "twitter",
  "youtube",
  "cosmos",
  "arena",
  "pinterest",
  "instagram",
  "tiktok",
  "reddit",
  "threads",
  "github",
  "substack",
  "tumblr",
  "savee",
  "behance",
  "vimeo",
  "dribbble",
  "unsplash",
  "bluesky",
  "marked",
  "linkedin",
  "facebook",
]);

/** A global run is shared by menu, shortcut, IPC, and scheduled callers. */
let allSourcesRun: Promise<void> | null = null;

function isSyncableSource(source: Source): boolean {
  return SYNCABLE_SOURCES.has(source);
}

export function isSyncAllSourcesRunning(): boolean {
  return allSourcesRun !== null;
}

export function syncAllSources(opts: SyncOptions = {}): Promise<void> {
  if (allSourcesRun) return allSourcesRun;
  const run = syncAllSourcesImpl(opts);
  const tracked = run.finally(() => {
    if (allSourcesRun === tracked) allSourcesRun = null;
  });
  allSourcesRun = tracked;
  return tracked;
}

async function syncAllSourcesImpl(opts: SyncOptions): Promise<void> {
  const cancelled = allSyncsCancelledSince();
  const now = Date.now();
  const wanted = (row: { id: string; sync: SourceSyncPrefs }) =>
    opts.trigger === "launch"
      ? !row.sync.paused
      : opts.globalDue === undefined ||
        isSourceFetchDue(
          row.sync,
          opts.globalDue,
          now,
          lastScheduledAt.get(row.id),
        );
  const accounts = (await listAccounts()).filter(
    (a) => isSyncableSource(a.source) && wanted(a),
  );
  const watches = (await listWatches()).filter(wanted);
  if (opts.globalDue !== undefined) {
    for (const row of [...accounts, ...watches]) {
      lastScheduledAt.set(row.id, now);
    }
  }
  const connected = await Promise.all(
    accounts.map(async (account) =>
      (await isAccountConnected(account).catch(() => false)) ? account : null,
    ),
  );
  const runnable = connected.filter((a): a is ConnectedAccount => a !== null);
  const sources = new Set<Source>([
    ...runnable.map((account) => account.source),
    ...watches.map((watch) => watch.source),
  ]);
  if (sources.size === 0 || cancelled()) return;

  await Promise.all(
    Array.from(sources).map(async (source) => {
      const group = runnable.filter((account) => account.source === source);
      await runFetchQueue(group, opts, syncAccount, getPrefs, cancelled);
      if (cancelled()) return;
      if (
        (opts.trigger === "cron" || opts.trigger === "launch") &&
        (await sourceNeedsSignIn(source))
      ) {
        return;
      }
      await runFetchQueue(
        watches.filter((watch) => watch.source === source),
        opts,
        watchNow,
        getPrefs,
        cancelled,
      );
    }),
  );
}

export async function syncSource(
  source: Source,
  opts: SyncOptions = {},
): Promise<void> {
  const cancelled = allSyncsCancelledSince();
  const accounts = await listAccountsForSource(source);
  await runFetchQueue(accounts, opts, syncAccount, getPrefs, cancelled);
  if (cancelled()) return;
  const watches = (await listWatches()).filter(
    (watch) => watch.source === source,
  );
  await runFetchQueue(watches, opts, watchNow, getPrefs, cancelled);
}

/**
 * A switch flipped during a long fetch applies to the next Account or Watch in the group.
 * The group stops once every fetch is cancelled: its rows were listed in a Library that
 * may have closed since.
 */
export async function runFetchQueue(
  rows: ReadonlyArray<{ id: string }>,
  opts: SyncOptions,
  run: (id: string, options: SyncOptions) => Promise<void>,
  readPrefs = getPrefs,
  cancelled = allSyncsCancelledSince(),
): Promise<void> {
  const scheduled = opts.trigger === "cron" || opts.trigger === "launch";
  for (const row of rows) {
    if (cancelled()) return;
    if (scheduled && !(await readPrefs()).system.fetchOnThisDevice) return;
    await run(row.id, opts).catch((cause: unknown) =>
      log.warn("[pond sync] fetch failed", row.id, cause),
    );
  }
}

export async function syncAccount(
  accountId: string,
  opts: AccountSyncOptions = {},
): Promise<void> {
  const account = await getAccount(accountId);
  if (!account) {
    log.warn("[pond sync] unknown account, skipping", accountId);
    return;
  }
  const { source } = account;
  if (source === "mymind" && isMymindConnecting(accountId)) return;
  const existing = inFlight.get(accountId);
  if (existing) {
    const ageSec = Math.round((Date.now() - existing.startedAt) / 1000);
    log.info(
      `[pond sync] already running (${ageSec}s), ignoring ${source}/${accountId} (${opts.trigger ?? "manual"})`,
    );
    return;
  }
  if (isImportPending(account.sync)) {
    log.info(
      `[pond sync] waiting for import choice, skipping ${source}/${accountId} (${opts.trigger ?? "manual"})`,
    );
    emit({
      accountId,
      source,
      state: "idle",
      message: IMPORT_PENDING_MESSAGE,
    });
    return;
  }
  if (skipsPausedSource(accountId, source, opts.trigger)) return;
  const continuing = opts.trigger === "continue";
  const scheduled = opts.trigger === "cron" || opts.trigger === "launch";
  if (scheduled && account.sync.continuation) {
    log.info(
      `[pond sync] ${source}/${accountId} is partway through its list, skipping (${opts.trigger})`,
    );
    return;
  }
  if (isSyncBlockedByStorageGuard()) {
    log.info(
      "[pond sync] blocked by storage guard, skipping",
      source,
      opts.trigger ?? "manual",
    );
    emit({
      accountId,
      source,
      state: "error",
      message: "Paused. Pond storage cap reached. Free space or raise the cap.",
      lastError: "storage_cap_exceeded",
    });
    return;
  }
  if (scheduled || continuing) {
    if (await sourceNeedsSignIn(source)) {
      log.info(`[pond sync] ${source} needs sign-in, skipping ${accountId}`);
      emit({
        accountId,
        source,
        state: "auth_required",
        message: `Sign in to ${sourceLabel(source)} again to resume syncing.`,
        lastError: "auth_required",
      });
      return;
    }
  } else {
    await liftSourceAuthStop(source);
  }
  const controller = new AbortController();
  let watchdogTripped = false;
  const watchdog = setTimeout(() => {
    watchdogTripped = true;
    log.warn(
      `[pond sync] watchdog tripped for ${source}/${accountId} after ${Math.round(SYNC_WATCHDOG_MS[source] / 60_000)}m; aborting`,
    );
    controller.abort();
  }, SYNC_WATCHDOG_MS[source]);
  const startedAt = Date.now();
  inFlight.set(accountId, {
    controller,
    startedAt,
    watchdog,
    source,
  });
  const ev: SyncRunEvent = startSyncEvent({
    source,
    accountId,
    trigger: opts.trigger ?? "manual",
    outcome: "ok",
  });
  emit({ accountId, source, state: "running", message: "Starting" });
  const listSync = listSyncFor(source);
  const walk = createListWalk(continuing);
  try {
    await patchAccountSync(accountId, {
      runningSince: new Date(startedAt).toISOString(),
    });
    await ensureAccountHandle(account);
    if (source === "mymind") {
      const { syncMymind } = await import("../mymind/sync");
      await syncMymind(account, controller.signal, ev, opts.maxItems);
    } else if (listSync) {
      await runListWalk(walk, () =>
        listSync(account, controller.signal, ev, opts.forceFull, continuing),
      );
    } else {
      await patchAccountSync(accountId, { lastError: "unsupported" });
      emit({
        accountId,
        source,
        state: "error",
        message: "This source doesn't support background sync yet.",
        lastError: "unsupported",
      });
      ev.outcome = "error";
      ev.error = { name: "Unsupported", message: "source has no sync runner" };
      return;
    }
    if (controller.signal.aborted) {
      ev.outcome = "aborted";
      const cfg = await getAccountSync(accountId);
      emit({
        accountId,
        source,
        state: watchdogTripped ? "error" : "idle",
        message: watchdogTripped ? "Sync timed out." : "Sync stopped.",
        lastSyncedAt: cfg.lastSyncedAt,
        lastError: watchdogTripped ? "watchdog_timeout" : cfg.lastError,
      });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log.error("[pond sync] fatal error", source, accountId, error);
    await patchAccountSync(accountId, { lastError: msg }).catch(
      (cause: unknown) =>
        log.warn("[pond sync] failed to record lastError", accountId, cause),
    );
    emit({
      accountId,
      source,
      state: "error",
      message: msg,
      lastError: msg,
    });
    ev.outcome = "error";
    ev.error = toErrorInfo(error);
  } finally {
    const entry = inFlight.get(accountId);
    if (entry) clearTimeout(entry.watchdog);
    const settled: Partial<SourceSyncPrefs> = { runningSince: null };
    if (entry?.cancelled) {
      settled.continuation = null;
    } else {
      const rest = await restAfter(
        account,
        watchdogTripped ? "error" : ev.outcome,
        continuing,
        walk.answer,
      )
        /** The plan as stored still holds, and a time that has passed is checked again. */
        .catch(() => undefined);
      if (rest !== undefined) settled.continuation = rest;
    }
    inFlight.delete(accountId);
    await patchAccountSync(accountId, settled).catch((cause: unknown) =>
      log.warn("[pond sync] failed to clear runningSince", accountId, cause),
    );
    ev.durationMs = Date.now() - startedAt;
    ev.lockHeldMs = ev.durationMs;
    ev.watchdogTripped = watchdogTripped;
    if (watchdogTripped) ev.outcome = "aborted";
    void commitEvent(ev);
  }
}

function listSyncFor(source: Source): typeof syncListSource | null {
  if (source === "twitter") return syncTwitter;
  if (source === "threads") return syncThreads;
  return LIST_HARVEST_SOURCES.has(source) ? syncListSource : null;
}

/**
 * What a run leaves for Pond to continue, or undefined to keep the plan as stored. A run Pond started must plan the
 * next part itself, or it's the last.
 */
async function restAfter(
  { id, source, sync }: ConnectedAccount,
  outcome: SyncRunEvent["outcome"],
  continuing: boolean,
  answer: number | null | undefined,
): Promise<SyncContinuation | null | undefined> {
  const signedOut = outcome === "auth_required";
  if (!continuing) {
    /** A look for new posts leaves an older walk's plan alone unless the Source refused it. */
    const refused =
      answer !== null && answer !== undefined && (signedOut || answer >= 400);
    const failed = signedOut || outcome === "error";
    return failed && (refused || (signedOut && answer === undefined))
      ? null
      : undefined;
  }
  if (signedOut || outcome === "error") {
    /** Without an answer the Source didn't refuse: the connection dropped, or there was no room to ask. */
    const unanswered = answer === null || (answer === undefined && !signedOut);
    /** Read again, because choosing what to import clears the plan while a run is still going. */
    const { continuation } = await getAccountSync(id);
    return unanswered && continuation
      ? await retryContinuation(source, continuation)
      : null;
  }
  if (outcome === "aborted") return undefined;
  if (isAllPaused() || isSourcePausedByUser(source)) return undefined;
  const { continuation } = await getAccountSync(id);
  return continuation?.at === sync.continuation?.at ? null : undefined;
}

/** The person's own cancel, which also drops the rest of a list Pond would have continued. */
export async function stopSync(accountId: string): Promise<void> {
  const running = inFlight.has(accountId);
  cancelSync(accountId, true);
  if (running) return;
  const account = await getAccount(accountId);
  if (!account?.sync.continuation) return;
  await patchAccountSync(accountId, { continuation: null });
  emit({ accountId, source: account.source, state: "done" });
}

export async function recoverInterruptedSyncs(): Promise<Array<string>> {
  const recovered: Array<string> = [];
  for (const account of await listAccounts()) {
    const cfg = await getAccountSync(account.id);
    if (!cfg.runningSince) continue;
    try {
      await patchAccountSync(account.id, {
        runningSince: null,
        lastError: "interrupted",
      });
    } catch (error) {
      log.warn(
        "[pond sync] failed to recover interrupted run",
        account.id,
        error,
      );
      continue;
    }
    recovered.push(account.id);
    emit({
      accountId: account.id,
      source: account.source,
      state: "idle",
      message: "Previous sync was interrupted.",
      lastSyncedAt: cfg.lastSyncedAt,
      lastError: "interrupted",
    });
  }
  if (recovered.length > 0) {
    log.info("[pond sync] recovered interrupted runs", recovered);
  }
  return recovered;
}
