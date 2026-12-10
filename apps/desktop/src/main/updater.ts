import { app } from "electron";
import log from "electron-log/main.js";
import { IPC } from "../shared/constants";
import type { OkResult, ReasonFailure } from "../shared/query-contracts-shared";
import type { UpdateNotice } from "../shared/update-notice";
import { getPrefs } from "./core/prefs";
import { createUpdaterCoordinator } from "./core/updater-coordinator";
import type { UpdaterPort } from "./core/updater-coordinator";
import { broadcast } from "./lib/broadcast";
import {
  prepareApplicationForUpdateInstall,
  runUpdateRestart,
  UPDATE_RESTART_EXIT_MS,
} from "./update-restart";
import {
  cleanupStaleUpdaterCache,
  resolveUpdaterCacheDir,
} from "./updater-cache";

let wired = false;
let installHandoff: Promise<void> | null = null;

function handoffDownloadedUpdate(install: () => void): Promise<void> {
  if (installHandoff) return installHandoff;
  const handoff = runUpdateRestart({
    armWatchdog: () => {
      setTimeout(() => {
        log.warn("[pond updater] install quit stalled; exiting");
        app.exit(0);
      }, UPDATE_RESTART_EXIT_MS).unref();
    },
    prepare: prepareApplicationForUpdateInstall,
    schedule: (task) => {
      setImmediate(task);
    },
    quitAndInstall: () => {
      try {
        install();
      } catch (error) {
        log.warn("[pond updater] quitAndInstall failed", error);
      }
    },
  }).catch((cause: unknown) => {
    installHandoff = null;
    throw cause instanceof Error
      ? cause
      : new Error("Couldn't install the update.");
  });
  installHandoff = handoff;
  return handoff;
}

async function loadUpdater(): Promise<UpdaterPort> {
  const { default: electronUpdaterPkg } = await import("electron-updater");
  const autoUpdater = electronUpdaterPkg.autoUpdater;
  autoUpdater.logger = log;
  /** A prerelease version would otherwise make electron-updater follow its prerelease feed. */
  autoUpdater.channel = "latest";
  autoUpdater.allowPrerelease = false;
  /** Setting `channel` turns downgrades on, and an older build may not open a Library a newer one migrated. */
  autoUpdater.allowDowngrade = false;
  return {
    autoDownload: () => autoUpdater.autoDownload,
    setAutoDownload: (value) => {
      autoUpdater.autoDownload = value;
    },
    setAutoInstallOnQuit: (value) => {
      autoUpdater.autoInstallOnAppQuit = value;
    },
    onAvailable: (listener) => {
      autoUpdater.on("update-available", (info) => listener(info.version));
    },
    onNotAvailable: (listener) => {
      autoUpdater.on("update-not-available", listener);
    },
    onError: (listener) => {
      autoUpdater.on("error", (error) => listener(error));
    },
    onDownloaded: (listener) => {
      autoUpdater.on("update-downloaded", (info) => listener(info.version));
    },
    onProgress: (listener) => {
      autoUpdater.on("download-progress", (info) => listener(info.percent));
    },
    check: async () => {
      const result = await autoUpdater.checkForUpdates();
      return result ? { version: result.updateInfo.version } : null;
    },
    download: async () => {
      await autoUpdater.downloadUpdate();
    },
    install: () => handoffDownloadedUpdate(() => autoUpdater.quitAndInstall()),
  };
}

async function removeStaleUpdaterCache(): Promise<void> {
  const cacheDir = await resolveUpdaterCacheDir({
    resourcesPath: process.resourcesPath,
  });
  if (!cacheDir) return;
  const result = await cleanupStaleUpdaterCache({
    cacheDir,
    currentVersion: app.getVersion(),
  });
  if (!result.action.startsWith("removed")) return;
  const version = result.version ? ` ${result.version}` : "";
  log.info(
    `[pond updater] removed${version} installer residue`,
    `${result.removedBytes} bytes`,
  );
}

const updater = createUpdaterCoordinator({
  isPackaged: () => app.isPackaged,
  loadUpdater,
  loadPreferences: async () => {
    const { autoInstall } = (await getPrefs()).updates;
    return { autoInstall };
  },
  publish: (notice) => broadcast(IPC.updateNotice, notice),
  scheduleTimeout: (callback, delay) => {
    setTimeout(callback, delay);
  },
  scheduleInterval: (callback, delay) => {
    setInterval(callback, delay);
  },
  info: (message, value) => log.info(message, value),
  warn: (message, error) => log.warn(message, error),
});

export function registerAutoUpdater(): void {
  if (wired) return;
  if (!app.isPackaged) {
    log.info("[pond updater] skipped (dev build)");
    return;
  }
  wired = true;
  void removeStaleUpdaterCache()
    .catch((cause: unknown) => {
      log.warn("[pond updater] installer cache cleanup failed", cause);
    })
    .then(() => updater.start())
    .catch((cause: unknown) => {
      wired = false;
      log.warn("[pond updater] setup failed", cause);
    });
}

export function applyUpdaterPrefs(): Promise<void> {
  return updater.applyPrefs();
}

export function currentUpdateNotice(): UpdateNotice | null {
  return updater.currentNotice();
}

/** Whether quitting Pond hands a downloaded update to the platform's installer. */
export function updateInstallsOnQuit(): boolean {
  return updater.installsOnQuit();
}

export function downloadAvailableUpdate(): Promise<
  OkResult | ReasonFailure<"dev_build">
> {
  return updater.download();
}

export function installDownloadedUpdate(): Promise<
  OkResult | ReasonFailure<"dev_build">
> {
  return updater.install();
}

export function checkForUpdatesNow(): Promise<
  OkResult<{ version?: string }> | ReasonFailure<"dev_build">
> {
  return updater.checkNow();
}
