/**
 * The fetching Pond does by itself: the schedule, lists it left unfinished and
 * the launch fetch. None of it needs a window, so the app and the server both
 * start it here.
 */
import log from "electron-log/main.js";
import { startStorageWatcher } from "./core/storage-watcher";
import { recoverInterruptedSyncs } from "./core/sync";
import { startLaunchSync } from "./core/sync/launch";
import type { LaunchSyncResult } from "./core/sync/launch";
import {
  registerListContinuationCron,
  registerSyncCron,
  registerYtDlpUpdateCron,
} from "./crons";

export interface ScheduledFetchingDeps {
  recoverInterruptedSyncs: () => Promise<Array<string>>;
  registerYtDlpUpdateCron: () => void;
  registerSyncCron: () => void;
  registerListContinuationCron: () => void;
  startStorageWatcher: () => Promise<void>;
  startLaunchSync: () => Promise<LaunchSyncResult>;
}

const liveDeps: ScheduledFetchingDeps = {
  recoverInterruptedSyncs,
  registerYtDlpUpdateCron,
  registerSyncCron,
  registerListContinuationCron,
  startStorageWatcher,
  startLaunchSync,
};

/** Each schedule checks `system.fetchOnThisDevice` when it comes due, so a computer that opted out starts them and fetches nothing. */
export async function startScheduledFetching(
  deps: ScheduledFetchingDeps = liveDeps,
): Promise<void> {
  /** A run cut short by the last quit still reads as running until this clears it. */
  await deps
    .recoverInterruptedSyncs()
    .catch((cause: unknown) =>
      log.warn("[pond] interrupted-sync recovery failed", cause),
    );
  deps.registerYtDlpUpdateCron();
  deps.registerSyncCron();
  deps.registerListContinuationCron();
  /** The launch fetch asks the storage guard, so the guard has its first reading before it. */
  await deps
    .startStorageWatcher()
    .catch((cause: unknown) =>
      log.warn("[pond] storage watcher failed to start", cause),
    );
  void deps
    .startLaunchSync()
    .catch((cause: unknown) =>
      log.warn("[pond] launch sync failed to start", cause),
    );
}
