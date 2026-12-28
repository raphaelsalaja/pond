/**
 * The services Pond runs without a window: servers, crons, sync, imports and
 * the queue. The entry loads this module after the first window or tray, so
 * none of it holds up launch.
 */
import { existsSync } from "node:fs";
import type { Server as NetServer } from "node:net";
import { SAFARI_APP_GROUP } from "@pond/schema/native";
import { app, globalShortcut, powerMonitor } from "electron";
import log from "electron-log/main.js";
import { IPC } from "../shared/constants";
import type { ShortcutId } from "../shared/shortcuts";
import { fishMcp } from "./core/agent/fish-mcp/live";
import { endMcpProcesses } from "./core/agent/mcp-processes";
import { startAutoImport, stopAutoImport } from "./core/auto-import";
import { captures } from "./core/captures";
import { closeCombineImagesWindow } from "./core/combine-images-window";
import { registerSyncActionListener } from "./core/executor";
import { closeFileRingOverlay } from "./core/file-ring-overlay";
import { startFishRoutines } from "./core/fish";
import {
  startGlobalShortcuts,
  summonShortcutTarget,
} from "./core/global-shortcuts";
import { syncLibraryRootMetadata } from "./core/library-ops";
import { stopLibraryTransfers } from "./core/library-transfers";
import { startNoteLockSession } from "./core/note-lock/auto-lock";
import { sweepLockedNotes } from "./core/note-lock/lock-note";
import { flushGovernor } from "./core/pipeline/rate-governor";
import {
  releaseReconcilerForQuit,
  resumeReconcilerAfterSuspend,
  startReconciler,
  suspendReconciler,
} from "./core/pipeline/reconciler-client";
import { disposeQueueWorkerHost } from "./core/pipeline/worker-host";
import { getPrefs } from "./core/prefs";
import { closePreviewWindows } from "./core/preview-windows";
import { closeQuickCapture } from "./core/quick-capture-overlay";
import {
  disposeHiddenWindow,
  restoreInterruptedScreenshotThemes,
} from "./core/refresh/harvest-window";
import { disposeRenderCardWindow } from "./core/render-card";
import { disposePostRenderHost } from "./core/render-post";
import {
  startStorageWatcher,
  stopStorageWatcher,
} from "./core/storage-watcher";
import { recoverInterruptedSyncs, subscribeToSyncStatus } from "./core/sync";
import { startLaunchSync } from "./core/sync/launch";
import { announceSyncStop } from "./core/sync/sync-status";
import {
  registerCacheMaintenanceCron,
  registerInboxSnoozeCron,
  registerListContinuationCron,
  registerShareLinkExpiryCron,
  registerSyncCron,
  registerTrashCron,
  registerYtDlpUpdateCron,
} from "./crons";
import { toggleFileRing } from "./ipc/file-ring-overlay";
import { loadQueryRegistry } from "./ipc/queries";
import { waitForLibraryLocationChanges } from "./ipc/queries/library-locations";
import { toggleQuickCapture } from "./ipc/quick-capture-overlay";
import { broadcast } from "./lib/broadcast";
import { rotateBundleBackups } from "./lib/library-config";
import { killTrackedProcessTrees } from "./lib/process-tree";
import {
  startLibraryBackgroundWork,
  stopLibraryBackgroundWork,
  watchLibraryFolder,
} from "./library-services";
import { openAppGroupContainer } from "./native/app-group";
import { writeNativeHostManifests } from "./native/manifests";
import {
  queuedSavesPath,
  safariQueuedSavesPath,
  safariSocketPath,
} from "./native/paths";
import { watchQueuedSaves } from "./native/queued-saves";
import { startNativeServer, stopNativeServer } from "./native/server";
import { libraryRoot, resolvePaths } from "./paths";
import { runtimeControls } from "./runtime";
import { queueTrayRefresh } from "./tray";
import { updateInstallsOnQuit } from "./updater";
import { getMainWindow, initTray, summonMainWindow } from "./window";

const SERVER_CLOSE_MS = 3000;

let nativeServer: NetServer | null = null;
let safariServer: NetServer | null = null;
const stopQueuedSaves: Array<() => void> = [];

export async function startBackgroundServices(
  rendererReady: Promise<void>,
): Promise<void> {
  if (!process.env.POND_SANDBOX) {
    await registerSummonHotkey();
  }

  watchLibraryFolder();
  startNoteLockSession();

  try {
    await syncLibraryRootMetadata();
    if (existsSync(libraryRoot())) {
      snapshotBundleJsons();
    }
  } catch (error) {
    log.warn("[pond] recording active library failed", error);
  }

  void startDeferredMaintenance(rendererReady);

  /** The Local API serves the query operations, so they must be registered first. */
  await loadQueryRegistry();
  await Promise.allSettled([
    startHttpServer(),
    startNativeServers(),
    registerNativeHosts(),
  ]);

  await restoreInterruptedScreenshotThemes().catch((cause: unknown) =>
    log.warn("[pond] screenshot theme restore failed", cause),
  );
  await recoverInterruptedSyncs().catch((cause: unknown) =>
    log.warn("[pond] interrupted-sync recovery failed", cause),
  );
  await sweepLockedNotes().catch((cause: unknown) =>
    log.warn("[pond] locked Note sweep failed", cause),
  );
  registerTrashCron();
  registerInboxSnoozeCron();
  registerShareLinkExpiryCron();
  registerYtDlpUpdateCron();
  registerSyncCron();
  registerListContinuationCron();
  registerCacheMaintenanceCron();
  await startStorageWatcher().catch((cause: unknown) =>
    log.warn("[pond] storage watcher failed to start", cause),
  );
  void startLaunchSync().catch((cause: unknown) =>
    log.warn("[pond] launch sync failed to start", cause),
  );
  void captures
    .recover()
    .catch((cause: unknown) =>
      log.warn("[pond] capture recovery failed", cause),
    );
  /** Saves the browser extension sent while Pond was closed. */
  takeQueuedSaves(queuedSavesPath());
  /** Safari's handler can only write inside the App Group container, which `startNativeServers` has asked for by now. */
  if (safariServer) takeQueuedSaves(safariQueuedSavesPath());
  void startAutoImport().catch((cause: unknown) =>
    log.warn("[pond] auto-import failed to start", cause),
  );

  /** Launch skips the tray when the menu bar icon is off; showing it here keeps its options for when it is turned back on. */
  await initTray();
  registerSyncActionListener(() => queueTrayRefresh());
  startFishRoutines({ onSyncAction: registerSyncActionListener });

  void runtimeControls
    .applyPrefsAtRuntime()
    .catch((cause: unknown) =>
      log.warn("[pond] applyPrefsAtRuntime failed", cause),
    );

  subscribeToSyncStatus((status) => broadcast(IPC.syncStatus, status));
}

function takeQueuedSaves(folder: string): void {
  void watchQueuedSaves(folder, async (draft) => {
    await captures.accept(draft);
  })
    .then((stop) => {
      stopQueuedSaves.push(stop);
    })
    .catch((cause: unknown) =>
      log.warn("[pond] queued saves failed to start", folder, cause),
    );
}

async function startHttpServer(): Promise<void> {
  if (process.env.POND_SANDBOX) return;
  try {
    await runtimeControls.startHttpServer();
  } catch (error) {
    log.error("[pond] http server failed to start", error);
  }
}

async function startNativeServers(): Promise<void> {
  try {
    nativeServer = await startNativeServer();
  } catch (error) {
    log.error("[pond] native host failed to start", error);
  }
  /** Only a signed build carries the App Group entitlement that opens the shared container. */
  if (
    process.platform !== "darwin" ||
    !app.isPackaged ||
    process.env.POND_SANDBOX
  ) {
    return;
  }
  /** macOS refuses the socket (EPERM) until Pond has asked for the container. */
  if (!openAppGroupContainer(SAFARI_APP_GROUP)) {
    log.warn("[pond] app group container unavailable", SAFARI_APP_GROUP);
  }
  try {
    safariServer = await startNativeServer({ path: safariSocketPath() });
  } catch (error) {
    log.error("[pond] Safari native host failed to start", error);
  }
}

/** Manifests must keep pointing at the real app, and registration never depends on the socket binding. */
async function registerNativeHosts(): Promise<void> {
  if (process.env.POND_SANDBOX) return;
  try {
    await writeNativeHostManifests();
  } catch (error) {
    log.error("[pond] native host registration failed", error);
  }
}

async function startDeferredMaintenance(
  rendererReady: Promise<void>,
): Promise<void> {
  const fallback = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 10_000);
    timer.unref();
  });
  await Promise.race([rendererReady, fallback]);
  startReconciler();
  powerMonitor.on("suspend", () => {
    void suspendReconciler();
  });
  powerMonitor.on("resume", () => {
    void resumeReconcilerAfterSuspend();
  });

  await startLibraryBackgroundWork();
}

function snapshotBundleJsons(): void {
  try {
    const paths = resolvePaths();
    rotateBundleBackups(paths.backupDir, [
      paths.libraryMetadata,
      paths.settingsFile,
      paths.tagsFile,
    ]);
  } catch (error) {
    log.warn("[pond] bundle backup snapshot failed", error);
  }
}

const run = (action: () => Promise<void>) => () => {
  void action().catch((cause: unknown) => log.warn("[pond shortcut]", cause));
};

async function registerSummonHotkey() {
  startGlobalShortcuts(
    globalShortcut,
    {
      "app.summon": run(async () => {
        const { shortcuts } = await getPrefs();
        const win = getMainWindow();
        if (
          summonShortcutTarget(
            shortcuts.overrides,
            Boolean(win && !win.isDestroyed() && win.isFocused()),
            process.platform === "darwin",
          ) === "renderer"
        ) {
          win?.webContents.send(
            IPC.shortcutAction,
            "view.layout-cycle" satisfies ShortcutId,
          );
          return;
        }
        await summonMainWindow();
      }),
      "app.file-ring": run(toggleFileRing),
      "app.quick-capture": run(toggleQuickCapture),
    },
    (await getPrefs()).shortcuts.overrides,
  );
}

function withDeadline(work: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out after ${ms}ms`)),
      ms,
    );
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Windows ends the session without emitting before-quit, so this flushes what cannot be rebuilt. */
export function flushForSessionEnd(): void {
  announceSyncStop();
  void releaseReconcilerForQuit().catch((cause: unknown) =>
    log.warn("[pond] queue release failed", cause),
  );
  killTrackedProcessTrees();
  try {
    flushGovernor();
  } catch (error) {
    log.warn("[pond] governor flush failed", error);
  }
}

/** `closeHeadlessServer` runs between the native hosts and the Local API, the order quit has always used. */
export async function stopBackgroundServices(
  closeHeadlessServer: () => Promise<void>,
): Promise<void> {
  announceSyncStop();
  stopLibraryBackgroundWork();
  globalShortcut.unregisterAll();
  try {
    await waitForLibraryLocationChanges();
    await stopAutoImport();
    await stopLibraryTransfers("interrupt");
  } catch (error) {
    log.warn("[pond] auto import shutdown failed", error);
  }
  try {
    await releaseReconcilerForQuit();
  } catch (error) {
    log.warn("[pond] queue release failed", error);
  }
  try {
    stopStorageWatcher();
  } catch (error) {
    log.warn("[pond] storage watcher stop failed", error);
  }
  try {
    flushGovernor();
  } catch (error) {
    log.warn("[pond] governor flush failed", error);
  }
  try {
    disposeHiddenWindow();
  } catch (error) {
    log.warn("[pond] hidden window dispose failed", error);
  }
  try {
    disposeRenderCardWindow();
  } catch (error) {
    log.warn("[pond] render-card window dispose failed", error);
  }
  disposeQueueWorkerHost();
  disposePostRenderHost();
  killTrackedProcessTrees();
  closePreviewWindows();
  closeCombineImagesWindow();
  closeFileRingOverlay();
  closeQuickCapture();
  try {
    await withDeadline(
      Promise.all([
        stopNativeServer(nativeServer),
        stopNativeServer(safariServer),
      ]).then(() => undefined),
      SERVER_CLOSE_MS,
    );
    nativeServer = null;
    safariServer = null;
    for (const stop of stopQueuedSaves.splice(0)) stop();
  } catch (error) {
    log.warn("[pond] native host close failed", error);
  }
  try {
    await withDeadline(closeHeadlessServer(), SERVER_CLOSE_MS);
  } catch (error) {
    log.warn("[pond server] close failed", error);
  }
  try {
    await withDeadline(runtimeControls.closeHttpServer(), SERVER_CLOSE_MS);
  } catch (error) {
    log.warn("[pond] http server close failed", error);
  }
  try {
    await withDeadline(fishMcp.closeAll(), SERVER_CLOSE_MS);
  } catch (error) {
    log.warn("[pond] fish MCP close failed", error);
  }
  /** ShipIt cancels the install while any copy of Pond runs, so this goes last to leave MCP clients little time to start another. */
  if (process.platform === "darwin" && updateInstallsOnQuit()) {
    try {
      const ended = await endMcpProcesses(process.execPath);
      log.info("[pond] ended MCP processes for the update", ended);
    } catch (error) {
      log.warn("[pond] ending MCP processes failed", error);
    }
  }
}
