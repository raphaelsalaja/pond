import { dirname } from "node:path";
import { saves } from "@pond/schema/db";
import { net } from "electron";
import log from "electron-log/main.js";
import { isSyncScheduleDue } from "../shared/sync-schedule";
import { returnDueSnoozes } from "./core/inbox";
import { emptyTrashOlderThan } from "./core/library-ops";
import { notificationLog } from "./core/notifications";
import { getPrefs } from "./core/prefs";
import { maybeUpdateYtDlp, recoverYtDlp } from "./core/refresh/yt-dlp-updater";
import { stopExpiredShareLinksNow } from "./core/share-links";
import { isSyncBlockedByStorageGuard } from "./core/storage-watcher";
import { syncAllSources } from "./core/sync";
import { continueListWalks } from "./core/sync/continue-walks";
import { sweepThumbnailCache } from "./core/thumbnail-cache";
import {
  electronWebCacheSessions,
  trimWebCache,
  WEB_CACHE_TRIM_BYTES,
} from "./core/web-cache";
import { getDb } from "./db";
import { schedule } from "./lib/scheduler";
import { appDataRoot, libraryId, thumbnailCacheRoot } from "./paths";

export function registerTrashCron() {
  schedule({
    name: "trash",
    every: 60 * 60 * 1000,
    initialDelay: 30_000,
    fn: async () => {
      const prefs = await getPrefs();
      const days = prefs.trash.autoEmptyDays;
      if (days === null) return;
      const purged = await emptyTrashOlderThan(days);
      if (purged > 0) {
        log.info(
          `[pond trash-cron] purged ${purged} items older than ${days}d`,
        );
      }
    },
  });
}

/** Pond removes an expired Share Link's files the next time this runs while it's open. */
export function registerShareLinkExpiryCron() {
  schedule({
    name: "share-link-expiry",
    every: 10 * 60 * 1000,
    initialDelay: 60_000,
    fn: stopExpiredShareLinksNow,
  });
}

/** Electron has no size cap for a session's cache, so a store that grows past the limit is cleared instead. */
async function trimWebCacheNow(): Promise<void> {
  const trimmed = await trimWebCache({
    userData: appDataRoot(),
    sessions: electronWebCacheSessions,
    thresholdBytes: WEB_CACHE_TRIM_BYTES,
  });
  if (trimmed.cleared > 0) log.info("[pond web-cache] trimmed", trimmed);
}

async function sweepThumbnailsNow(): Promise<void> {
  const open = libraryId();
  const root = dirname(thumbnailCacheRoot());
  const db = await getDb();
  const rows = await db.select({ id: saves.id }).from(saves);
  /** Save ids from one Library would mark every thumbnail of another as orphaned. */
  if (libraryId() !== open) return;
  const swept = await sweepThumbnailCache({
    root,
    libraryId: open,
    liveSaveIds: new Set(rows.map((row) => row.id)),
  });
  if (swept.removed > 0) log.info("[pond thumbnails] swept", swept);
}

export function registerCacheMaintenanceCron() {
  schedule({
    name: "cache-maintenance",
    every: 24 * 60 * 60 * 1000,
    initialDelay: 5 * 60_000,
    fn: async () => {
      await trimWebCacheNow().catch((cause: unknown) =>
        log.warn("[pond web-cache] trim failed", cause),
      );
      await sweepThumbnailsNow().catch((cause: unknown) =>
        log.warn("[pond thumbnails] sweep failed", cause),
      );
    },
  });
}

export function registerInboxSnoozeCron() {
  schedule({
    name: "inbox-snooze",
    every: 60_000,
    initialDelay: 15_000,
    fn: async () => {
      const returned = await returnDueSnoozes();
      if (returned > 0) {
        log.info(`[pond inbox] ${returned} snoozed saves back in review`);
      }
      const notifications = await notificationLog.returnDueSnoozes();
      if (notifications > 0) {
        log.info(`[pond inbox] ${notifications} snoozed notifications back`);
      }
    },
  });
}

export function registerYtDlpUpdateCron() {
  /** A binary left broken by an interrupted update must not wait for the first scheduled check. */
  void recoverYtDlp();
  schedule({
    name: "yt-dlp-update",
    every: 24 * 60 * 60 * 1000,
    initialDelay: 5000,
    /** Windows antivirus flags a new app that downloads and runs an exe at first launch, so the first install waits for a video. */
    fn: () => maybeUpdateYtDlp({ install: process.platform !== "win32" }),
  });
}

/** Compares each unfinished walk's own time with the clock, so one that came due while the computer slept starts once it wakes. */
export function registerListContinuationCron() {
  schedule({ name: "list-continuation", every: 60_000, fn: continueListWalks });
}

let lastSyncCronRunAt = 0;
const SYNC_CRON_JITTER_MS = 10 * 60_000;
const CRON_BATCH_LIMIT = 150;

export function registerSyncCron() {
  let running = false;
  let calendarSince = Date.now();
  let calendarRule: string | undefined;
  schedule({
    name: "sync-all",
    every: 60_000,
    initialDelay: 60_000,
    fn: async () => {
      if (running) return;
      running = true;
      try {
        const prefs = await getPrefs();
        const cron = prefs.sync.cron;
        const rule = JSON.stringify({
          enabled: cron.enabled && prefs.system.fetchOnThisDevice,
          calendar: cron.calendar,
          recurrence: cron.recurrence,
        });
        if (calendarRule !== undefined && calendarRule !== rule) {
          calendarSince = Date.now();
        }
        calendarRule = rule;
        if (!cron.enabled || !prefs.system.fetchOnThisDevice) return;
        if (isSyncBlockedByStorageGuard()) {
          log.info("[pond sync-cron] storage guard active, skipping");
          return;
        }
        if (!net.isOnline()) {
          log.info("[pond sync-cron] offline, skipping");
          return;
        }
        const globalDue = isSyncScheduleDue(
          cron,
          new Date(),
          lastSyncCronRunAt,
          calendarSince,
        );
        if (globalDue) {
          if (!cron.calendar && !cron.recurrence) {
            const jitter = Math.floor(Math.random() * SYNC_CRON_JITTER_MS);
            await new Promise((resolve) => {
              setTimeout(resolve, jitter);
            });
          }
          const latest = await getPrefs();
          if (!latest.system.fetchOnThisDevice) return;
          if (JSON.stringify(latest.sync.cron) !== JSON.stringify(cron)) return;
          if (!net.isOnline() || isSyncBlockedByStorageGuard()) return;
          lastSyncCronRunAt = Date.now();
          log.info("[pond sync-cron] starting background sync", {
            intervalHours: cron.intervalHours,
          });
        }
        await syncAllSources({
          trigger: "cron",
          maxItems: CRON_BATCH_LIMIT,
          globalDue,
        });
      } finally {
        running = false;
      }
    },
  });
}
