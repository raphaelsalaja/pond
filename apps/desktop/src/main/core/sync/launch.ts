import type { Prefs } from "@pond/schema/db";
import { net } from "electron";
import log from "electron-log/main.js";
import { syncAllSources } from ".";
import { inShownLibrary } from "../open-library";
import { getPrefs } from "../prefs";
import { isSyncBlockedByStorageGuard } from "../storage-watcher";
import { lastFullFetch } from "./last-full-fetch";

interface LaunchSyncDeps {
  getPrefs: () => Promise<Prefs>;
  isOnline: () => boolean;
  isBlocked: () => boolean;
  syncAll: () => Promise<void>;
  /** Launch runs in no Library, so the fetch enters the one shown. */
  inLibrary: (run: () => Promise<void>) => Promise<void>;
}

const liveDeps: LaunchSyncDeps = {
  getPrefs,
  isOnline: () => net.isOnline(),
  isBlocked: isSyncBlockedByStorageGuard,
  /** This fetches everything the schedule would, so the interval counts from here. */
  syncAll: () => lastFullFetch.run(() => syncAllSources({ trigger: "launch" })),
  inLibrary: inShownLibrary,
};

export type LaunchSyncResult =
  | "disabled"
  | "offline"
  | "storage_blocked"
  | "started";

/** Runs once during main-process initialization, never when a renderer window reopens. */
export async function startLaunchSync(
  deps: LaunchSyncDeps = liveDeps,
): Promise<LaunchSyncResult> {
  const prefs = await deps.getPrefs();
  if (!prefs.system.fetchOnThisDevice || !prefs.sync.launch) return "disabled";
  if (deps.isBlocked()) return "storage_blocked";
  if (!deps.isOnline()) return "offline";
  void deps
    .inLibrary(deps.syncAll)
    .catch((cause: unknown) =>
      log.warn("[pond launch-sync] global sync failed", cause),
    );
  return "started";
}
