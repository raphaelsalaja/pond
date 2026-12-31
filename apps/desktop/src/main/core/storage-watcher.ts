import type { Prefs } from "@pond/schema/db";
import { BrowserWindow } from "electron";
import log from "electron-log/main.js";
import { IPC } from "../../shared/constants";
import { outsideLibrary } from "../database/guest";
import { labelWork } from "../lib/main-thread-work";
import { inSecondWindowLibrary } from "./open-library";
import { getPrefs } from "./prefs";
import { getStorageSnapshot } from "./storage-stats";
import { cancelAllSyncs } from "./sync/sync-status";

type StorageGuardAction = "warn" | "pauseSync" | "pauseVideo";
type StorageGuardState = "ok" | "warn" | "exceeded";

interface StorageGuardStatus {
  state: StorageGuardState;
  pondBytes: number;
  capBytes: number | null;
  warnBytes: number | null;
  action: StorageGuardAction;
  appliedAt: string;
}

let timer: NodeJS.Timeout | null = null;
let intervalMs: number | null = null;
/** What the guard reports before it has measured the open Library. */
const UNMEASURED: StorageGuardStatus = {
  state: "ok",
  pondBytes: 0,
  capBytes: null,
  warnBytes: null,
  action: "warn",
  appliedAt: new Date(0).toISOString(),
};
let lastStatus = UNMEASURED;
/** Goes up each time the guard stops, so a measurement begun before then is told apart. */
let stops = 0;

let syncBlocked = false;
let videoBlocked = false;

const GIB_BYTES = 1024 * 1024 * 1024;

export function isSyncBlockedByStorageGuard(): boolean {
  return syncBlocked;
}

export function isAutoVideoBlockedByStorageGuard(): boolean {
  return videoBlocked;
}

/** The guard measures the first window's Library. A second window's reads as not measured. */
export function getStorageGuardState(): StorageGuardStatus {
  return inSecondWindowLibrary() ? UNMEASURED : lastStatus;
}

export async function startStorageWatcher(): Promise<void> {
  if (timer) return;
  await applyStorageWatcherPrefs();
}

export function stopStorageWatcher(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  intervalMs = null;
  syncBlocked = false;
  videoBlocked = false;
  /** The Library is closing. Its size says nothing about the one that opens next. */
  lastStatus = UNMEASURED;
  stops += 1;
}

export async function applyStorageWatcherPrefs(): Promise<void> {
  let prefs: Prefs;
  try {
    prefs = await getPrefs();
  } catch (error) {
    log.warn("[pond storage-watcher] prefs read failed", error);
    return;
  }
  const cfg = prefs.storage;
  if (!cfg.guardsEnabled) {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    intervalMs = null;
    if (syncBlocked || videoBlocked) {
      log.info("[pond storage-watcher] guards disabled, clearing flags");
      syncBlocked = false;
      videoBlocked = false;
    }
    lastStatus = {
      state: "ok",
      pondBytes: lastStatus.pondBytes,
      capBytes: null,
      warnBytes: null,
      action: cfg.action,
      appliedAt: new Date().toISOString(),
    };
    broadcast(lastStatus);
    return;
  }

  const minutes = clampInterval(cfg.watchIntervalMinutes);
  const nextMs = minutes * 60 * 1000;
  if (timer && intervalMs === nextMs) {
    void labelWork("storage-guard", runTick);
    return;
  }
  if (timer) clearInterval(timer);
  intervalMs = nextMs;
  /** Settings can start this from a Library's query; it watches whichever Library is open. */
  timer = outsideLibrary(() =>
    setInterval(() => void labelWork("storage-guard", runTick), nextMs),
  );
  void labelWork("storage-guard", runTick);
}

function clampInterval(minutes: number): number {
  if (!Number.isFinite(minutes)) return 5;
  return Math.max(1, Math.min(60, Math.floor(minutes)));
}

async function runTick(): Promise<void> {
  const startedAt = stops;
  let prefs: Prefs;
  try {
    prefs = await getPrefs();
  } catch (error) {
    log.warn("[pond storage-watcher] tick prefs read failed", error);
    return;
  }
  const cfg = prefs.storage;
  if (!cfg.guardsEnabled) return;

  const someWindowVisible = BrowserWindow.getAllWindows().some(
    (w) => !w.isDestroyed() && w.isVisible(),
  );

  let snapshot: Awaited<ReturnType<typeof getStorageSnapshot>>;
  try {
    snapshot = await getStorageSnapshot();
  } catch (error) {
    log.warn("[pond storage-watcher] snapshot failed", error);
    return;
  }
  /** The guard stopped while this ran: the size belongs to a Library that has closed. */
  if (startedAt !== stops) return;

  const cap =
    cfg.maxLibraryGb === null || cfg.maxLibraryGb === undefined
      ? null
      : Math.max(0, cfg.maxLibraryGb) * GIB_BYTES;
  const warnPct = Math.max(50, Math.min(100, cfg.warnAtPercent || 80));
  const warnBytes = cap === null ? null : (cap * warnPct) / 100;

  let next: StorageGuardState = "ok";
  if (cap !== null) {
    if (snapshot.pondBytes >= cap) {
      next = "exceeded";
    } else if (warnBytes !== null && snapshot.pondBytes >= warnBytes) {
      next = "warn";
    }
  }

  applyAction(next, cfg.action);

  lastStatus = {
    state: next,
    pondBytes: snapshot.pondBytes,
    capBytes: cap,
    warnBytes,
    action: cfg.action,
    appliedAt: new Date().toISOString(),
  };

  if (someWindowVisible) {
    broadcast(lastStatus);
  }
}

function applyAction(state: StorageGuardState, action: StorageGuardAction) {
  if (state !== "exceeded") {
    if (syncBlocked || videoBlocked) {
      log.info(
        `[pond storage-watcher] dropped below cap, clearing guard flags (state=${state})`,
      );
    }
    syncBlocked = false;
    videoBlocked = false;
    return;
  }
  if (action === "warn") {
    syncBlocked = false;
    videoBlocked = false;
    return;
  }
  if (action === "pauseSync") {
    if (!syncBlocked) {
      log.info("[pond storage-watcher] cap exceeded, pausing source syncs");
      try {
        cancelAllSyncs();
      } catch (error) {
        log.warn("[pond storage-watcher] cancelAllSyncs threw", error);
      }
    }
    syncBlocked = true;
    videoBlocked = false;
    return;
  }
  if (action === "pauseVideo") {
    if (!videoBlocked) {
      log.info(
        "[pond storage-watcher] cap exceeded, pausing auto video downloads",
      );
    }
    syncBlocked = false;
    videoBlocked = true;
    return;
  }
}

function broadcast(status: StorageGuardStatus): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.storageStatus, status);
    }
  }
}
