import type { Source, SourceSyncPrefs, WatchedAccount } from "@pond/schema/db";
import { saves } from "@pond/schema/db";
import type { SyncRunEvent } from "@pond/schema/events";
import { WATCH_NEEDS_SESSION } from "@pond/schema/watches";
import { and, count, eq, inArray, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import log from "electron-log/main.js";
import { getDb } from "../../db";
import { commitEvent, startSyncEvent, toErrorInfo } from "../../lib/wide-event";
import { enqueue } from "../pipeline/enqueue";
import { isSyncBlockedByStorageGuard } from "../storage-watcher";
import { listAccountsForSource, partitionForAccount } from "../sync/accounts";
import { emit, inFlight, skipsPausedSource } from "../sync/sync-status";
import { getWatch, getWatchSync, patchWatchSync } from "../sync/watches";
import { listArenaWatch } from "./arena";
import { listCosmosWatch } from "./cosmos-scrape";
import { readFeed, readFeedHistory } from "./feed";
import { freshWatchEntries } from "./known";
import { listPinterestBoardWatch } from "./pinterest-board";
import { listPinterestWatch } from "./pinterest-rss";
import { listProfileWatch } from "./profile-scrape";
import type { WatchDepth, WatchEntry, WatchHarvestResult } from "./types";
import { listYtdlpWatch } from "./ytdlp-list";

interface WatchOptions {
  trigger?: "manual" | "cron" | "launch";
  /** `older` walks back past the newest posts, for Fetch Older Saves. */
  depth?: WatchDepth;
}

const WATCH_WATCHDOG_MS = 10 * 60_000;
const OLDER_WATCHDOG_MS = 20 * 60_000;

const FIRST_CHECK_CAP = 30;

export async function watchNow(
  watchId: string,
  opts: WatchOptions = {},
): Promise<void> {
  const watch = await getWatch(watchId);
  if (!watch) {
    log.warn("[pond watch] unknown watch, skipping", watchId);
    return;
  }
  const { source } = watch;
  const depth = opts.depth ?? "latest";
  const existing = inFlight.get(watchId);
  if (existing) {
    log.info(`[pond watch] already running, ignoring ${source}/${watchId}`);
    return;
  }
  if (skipsPausedSource(watchId, source, opts.trigger)) return;
  if (isSyncBlockedByStorageGuard()) {
    emit({
      accountId: watchId,
      source,
      state: "error",
      message: "Paused. Pond storage cap reached. Free space or raise the cap.",
      lastError: "storage_cap_exceeded",
    });
    return;
  }

  const controller = new AbortController();
  let watchdogTripped = false;
  const watchdog = setTimeout(
    () => {
      watchdogTripped = true;
      log.warn(`[pond watch] watchdog tripped for ${source}/${watchId}`);
      controller.abort();
    },
    depth === "older" ? OLDER_WATCHDOG_MS : WATCH_WATCHDOG_MS,
  );
  const startedAt = Date.now();
  inFlight.set(watchId, { controller, startedAt, watchdog, source });
  void patchWatchSync(watchId, {
    runningSince: new Date(startedAt).toISOString(),
  }).catch((cause: unknown) => {
    log.warn("[pond watch] running mark failed", watchId, cause);
  });
  const ev: SyncRunEvent = startSyncEvent({
    source,
    accountId: watchId,
    trigger: opts.trigger ?? "manual",
    outcome: "ok",
  });
  emit({
    accountId: watchId,
    source,
    state: "running",
    message: depth === "older" ? "Checking older posts" : "Checking",
  });
  try {
    await runWatch(watch, depth, controller.signal, ev);
    if (controller.signal.aborted) {
      ev.outcome = "aborted";
      const cfg = await getWatchSync(watchId);
      emit({
        accountId: watchId,
        source,
        state: watchdogTripped ? "error" : "idle",
        message: watchdogTripped ? "Check timed out." : "Check stopped.",
        lastSyncedAt: cfg.lastSyncedAt,
        lastError: watchdogTripped ? "watchdog_timeout" : cfg.lastError,
      });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log.error("[pond watch] fatal error", source, watchId, error);
    await patchWatchSync(watchId, { lastError: msg });
    emit({
      accountId: watchId,
      source,
      state: "error",
      message: msg,
      lastError: msg,
    });
    ev.outcome = "error";
    ev.error = toErrorInfo(error);
  } finally {
    const entry = inFlight.get(watchId);
    if (entry) clearTimeout(entry.watchdog);
    inFlight.delete(watchId);
    void patchWatchSync(watchId, { runningSince: null }).catch(
      (cause: unknown) => {
        log.warn("[pond watch] running clear failed", watchId, cause);
      },
    );
    ev.durationMs = Date.now() - startedAt;
    ev.lockHeldMs = ev.durationMs;
    ev.watchdogTripped = watchdogTripped;
    if (watchdogTripped) ev.outcome = "aborted";
    void commitEvent(ev);
  }
}

async function runWatch(
  watch: WatchedAccount,
  depth: WatchDepth,
  signal: AbortSignal,
  ev: SyncRunEvent,
): Promise<void> {
  const { source, id: watchId } = watch;
  const cfg = await getWatchSync(watchId);
  const firstCheck = cfg.lastFullSyncAt === null;
  const older = depth === "older";

  const harvest = await harvestWatch(watch, depth, signal);
  if (signal.aborted) {
    ev.outcome = "aborted";
    return;
  }
  if (!harvest.ok) {
    if (harvest.reason === "auth_required") {
      await patchWatchSync(watchId, { lastError: "auth_required" });
      emit({
        accountId: watchId,
        source,
        state: "auth_required",
        message:
          watch.kind === "feed"
            ? "The feed requires authentication. Use a public feed URL."
            : source === "pinterest" && older
              ? `Connect a Pinterest account that can see @${watch.handle} to fetch its older pins.`
              : source === "pinterest"
                ? `Connect a Pinterest account that can see @${watch.handle} to keep watching it.`
                : `Connect a ${source} account to keep watching @${watch.handle}.`,
        lastError: "auth_required",
      });
      ev.outcome = "auth_required";
      return;
    }
    if (harvest.reason === "rate_limited") {
      await patchWatchSync(watchId, { lastError: "rate_limited" });
      emit({
        accountId: watchId,
        source,
        state: "paused",
        message: "Rate limited. Will retry on the next check.",
        lastError: "rate_limited",
      });
      ev.outcome = "rate_limited";
      return;
    }
    const message =
      harvest.reason === "not_found"
        ? watch.kind === "feed"
          ? "No RSS or Atom feed was found at this URL."
          : `Couldn't find @${watch.handle} on ${source}.`
        : `Check failed: ${harvest.reason}.`;
    await patchWatchSync(watchId, { lastError: harvest.reason });
    emit({
      accountId: watchId,
      source,
      state: "error",
      message,
      lastError: harvest.reason,
    });
    ev.outcome = "error";
    ev.error = { name: "WatchHarvestError", message: harvest.reason };
    return;
  }

  const db = await getDb();
  const sourceFilter =
    watch.kind === "feed" ? undefined : eq(saves.source, source);
  const knownRows = await db
    .select({ source: saves.source, sourceId: saves.sourceId })
    .from(saves)
    .where(
      watch.kind === "feed"
        ? feedEntriesFilter(harvest.entries, source)
        : sourceFilter,
    );
  const totalRow = db
    .select({ c: count() })
    .from(saves)
    .where(and(sourceFilter, eq(saves.accountId, watchId)))
    .get();
  const ownedTotal = totalRow?.c ?? 0;

  const allFresh = await freshWatchEntries({
    entries: harvest.entries,
    fallback: source,
    present: knownRows,
  });
  const capped = firstCheck && !older;
  const fresh = capped ? allFresh.slice(0, FIRST_CHECK_CAP) : allFresh;
  if (capped && allFresh.length > fresh.length) {
    log.info(
      `[pond watch:${source}] first check cap: enqueueing ${fresh.length} of ${allFresh.length} fresh items`,
    );
  }
  ev.harvest = {
    seen: harvest.entries.length,
    fresh: fresh.length,
    recovery: 0,
  };

  if (fresh.length === 0) {
    const lastSyncedAt = await persistWatchWatermark(watchId, {
      firstCheck: firstCheck && harvest.entries.length > 0,
      newestId: null,
      total: ownedTotal,
    });
    emit({
      accountId: watchId,
      source,
      state: "done",
      message: older ? "No older posts to add." : "Nothing new.",
      lastSyncedAt,
      lastError: null,
    });
    ev.outcome = "noop";
    ev.enqueue = { succeeded: 0, failed: 0 };
    return;
  }

  emit({
    accountId: watchId,
    source,
    state: "running",
    message: "Queueing",
    progress: { current: 0, total: fresh.length },
  });
  const bulk = await enqueue(
    fresh.map((entry) => ({ url: entry.url })),
    { trigger: `watch:${source}`, accountId: watchId },
  );
  ev.enqueue = { succeeded: bulk.created + bulk.existing, failed: bulk.failed };
  if (signal.aborted) {
    ev.outcome = "aborted";
    return;
  }

  /** An older walk ends far below the newest post, so it leaves the newest-post mark alone. */
  const lastSyncedAt = await persistWatchWatermark(watchId, {
    firstCheck,
    newestId: older ? null : (fresh[0]?.sourceId ?? null),
    total: ownedTotal + bulk.created,
  });
  const noun = older ? "older post" : "new post";
  emit({
    accountId: watchId,
    source,
    state: "done",
    message: `Queued ${bulk.created} ${noun}${bulk.created === 1 ? "" : "s"}.`,
    progress: { current: fresh.length, total: fresh.length },
    lastSyncedAt,
    lastError: null,
  });
}

async function harvestWatch(
  watch: WatchedAccount,
  depth: WatchDepth,
  signal: AbortSignal,
): Promise<WatchHarvestResult> {
  const { source, handle, kind } = watch;
  if (source === "web" && kind === "feed") {
    return depth === "older"
      ? readFeedHistory(handle, fetch, signal)
      : readFeed(handle, fetch, signal);
  }
  if (source === "arena") {
    return listArenaWatch(handle, kind, signal, fetch, depth);
  }
  if (source === "youtube" || source === "tiktok") {
    return listYtdlpWatch(source, handle, kind, signal, depth);
  }
  if (source === "pinterest" && depth === "older") {
    return olderPinterestPins(watch, signal);
  }
  if (source === "pinterest") {
    const feed = await listPinterestWatch(handle, kind, signal);
    return listPinterestBoardWatch(watch, feed, async () => {
      const partition = await resolveViaPartition(watch);
      if (!partition) return null;
      const { latestPinterestPins } =
        await import("../refresh/harvest/pinterest/resource");
      return latestPinterestPins(partition, handle, signal);
    });
  }
  if (source === "cosmos") return listCosmosWatch(handle, depth);
  if (WATCH_NEEDS_SESSION.includes(source)) {
    const partition = await resolveViaPartition(watch);
    if (!partition) return { ok: false, reason: "auth_required" };
    return listProfileWatch(source, handle, partition, kind, depth);
  }
  return { ok: false, reason: "unknown" };
}

/** Pinterest's public feeds hold only the newest pins, so older ones come through a connected Account. */
async function olderPinterestPins(
  watch: WatchedAccount,
  signal: AbortSignal,
): Promise<WatchHarvestResult> {
  const partition = await resolveViaPartition(watch);
  if (!partition) return { ok: false, reason: "auth_required" };
  const { allPinterestPins } =
    await import("../refresh/harvest/pinterest/resource");
  const result = await allPinterestPins(
    partition,
    watch.handle,
    watch.kind === "board" || watch.handle.includes("/"),
    signal,
  );
  if (result.ok) {
    return {
      ok: true,
      entries: result.entries.map(({ url, sourceId }) => ({ url, sourceId })),
    };
  }
  return { ok: false, reason: result.reason };
}

/** Feed entries span Sources, so match each Source's IDs to stay on the `(source, source_id)` index. */
function feedEntriesFilter(
  entries: ReadonlyArray<WatchEntry>,
  fallback: Source,
): SQL {
  const idsBySource = new Map<Source, Array<string>>();
  for (const entry of entries) {
    const source = entry.source ?? fallback;
    const ids = idsBySource.get(source);
    if (ids) ids.push(entry.sourceId);
    else idsBySource.set(source, [entry.sourceId]);
  }
  return (
    or(
      ...[...idsBySource].map(([source, ids]) =>
        and(eq(saves.source, source), inArray(saves.sourceId, ids)),
      ),
    ) ?? sql`0`
  );
}

async function resolveViaPartition(
  watch: WatchedAccount,
): Promise<string | null> {
  const accounts = await listAccountsForSource(watch.source);
  const via = watch.via ? accounts.find((a) => a.id === watch.via) : undefined;
  const chosen = via ?? accounts[0];
  return chosen ? partitionForAccount(chosen.id) : null;
}

async function persistWatchWatermark(
  watchId: string,
  opts: { firstCheck: boolean; newestId: string | null; total: number },
): Promise<string> {
  const lastSyncedAt = new Date().toISOString();
  const patch: Partial<SourceSyncPrefs> = {
    lastSyncedAt,
    lastError: null,
    knownCount: opts.total,
  };
  if (opts.newestId) patch.highWaterMark = opts.newestId;
  if (opts.firstCheck) patch.lastFullSyncAt = lastSyncedAt;
  await patchWatchSync(watchId, patch);
  return lastSyncedAt;
}
