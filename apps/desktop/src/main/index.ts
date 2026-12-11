import { existsSync, mkdirSync } from "node:fs";
import type { Server as NetServer } from "node:net";
import { resolve as resolvePath } from "node:path";
import { SAFARI_APP_GROUP } from "@pond/schema/native";
import { app, globalShortcut, ipcMain, powerMonitor, session } from "electron";
import log from "electron-log/main.js";
import { DEFAULT_APP_ICON } from "../shared/app-icons";
import { IPC } from "../shared/constants";
import type { RecentMenuEntry } from "../shared/constants";
import type { ShortcutId } from "../shared/shortcuts";
import { sandboxAppPaths } from "./app-paths";
import { fishMcp } from "./core/agent/fish-mcp/live";
import { endMcpProcesses } from "./core/agent/mcp-processes";
import { createMcpSessionData } from "./core/agent/mcp-session-data";
import { startAutoImport, stopAutoImport } from "./core/auto-import";
import { captures } from "./core/captures";
import {
  closeCombineImagesWindow,
  registerCombineImagesWindowIpc,
} from "./core/combine-images-window";
import { ensureDefaultLibrary } from "./core/ensure-default-library";
import { registerSyncActionListener } from "./core/executor";
import { closeFileRingOverlay } from "./core/file-ring-overlay";
import { startFishRoutines } from "./core/fish";
import {
  startGlobalShortcuts,
  summonShortcutTarget,
} from "./core/global-shortcuts";
import { syncLibraryRootMetadata } from "./core/library-ops";
import { stopLibraryTransfers } from "./core/library-transfers";
import { startMachinePace } from "./core/machine-pace";
import { flushGovernor } from "./core/pipeline/rate-governor";
import {
  releaseReconcilerForQuit,
  resumeReconcilerAfterSuspend,
  startReconciler,
  suspendReconciler,
} from "./core/pipeline/reconciler-client";
import { disposeQueueWorkerHost } from "./core/pipeline/worker-host";
import { getPrefs, subscribePrefs } from "./core/prefs";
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
import type { SyncStatusUpdate } from "./core/sync";
import { startLaunchSync } from "./core/sync/launch";
import { flushTagsDump, hydrateTagsFromBundle } from "./core/tags-bundle";
import {
  registerCacheMaintenanceCron,
  registerInboxSnoozeCron,
  registerShareLinkExpiryCron,
  registerSyncCron,
  registerTrashCron,
  registerYtDlpUpdateCron,
} from "./crons";
import { getDb } from "./db";
import {
  deepLinkArg,
  handleDeepLink,
  handleSecondInstance,
  shouldOpenInitialWindow,
} from "./deep-link";
import { markSaveLinksReady } from "./deep-link-save";
import { settleDockAfterClose } from "./dock";
import {
  hardwareAccelerationOff,
  syncHardwareAcceleration,
} from "./hardware-acceleration";
import type { RunningServer } from "./http/server";
import { registerIpc } from "./ipc";
import {
  registerFileRingOverlayIpc,
  toggleFileRing,
} from "./ipc/file-ring-overlay";
import { waitForLibraryLocationChanges } from "./ipc/queries/library-locations";
import {
  registerQuickCaptureIpc,
  toggleQuickCapture,
} from "./ipc/quick-capture-overlay";
import { ensureIngestToken } from "./keychain";
import { broadcast } from "./lib/broadcast";
import { applyChromiumMemoryLimits } from "./lib/chromium-memory";
import { armExitWatchdog } from "./lib/exit-watchdog";
import { rotateBundleBackups } from "./lib/library-config";
import { LibraryMetadataError } from "./lib/library-id";
import { readLibraryPointer } from "./lib/library-pointer";
import { disableMenuActionImages } from "./lib/menu-action-images";
import { openAppInstance } from "./lib/open-app-instance";
import { killTrackedProcessTrees } from "./lib/process-tree";
import { RELAUNCH_ARG } from "./lib/relaunch";
import { limitSharpMemory } from "./lib/sharp-memory";
import {
  recoverMissingLibrary,
  recoverUnreadableLibrary,
} from "./library-recovery";
import {
  startLibraryBackgroundWork,
  stopLibraryBackgroundWork,
  watchLibraryFolder,
} from "./library-services";
import {
  consoleLoggingEnabled,
  protocolRegistration,
  resolveLaunchHidden,
  shouldStayResident,
} from "./lifecycle";
import { resolveLogFile } from "./logging";
import { handOffMcpToLauncher } from "./mcp-handoff";
import { installAppMenu, setMenuRecents } from "./menu";
import { closeMissingLibraryWindow } from "./missing-library-window";
import { openAppGroupContainer } from "./native/app-group";
import { writeNativeHostManifests } from "./native/manifests";
import { safariSocketPath } from "./native/paths";
import { startNativeServer, stopNativeServer } from "./native/server";
import { flushOpenFiles, queueOpenFile } from "./open-files";
import { libraryRoot, resolvePaths } from "./paths";
import type { PondPaths } from "./paths";
import { registerProtocol, registerScheme } from "./protocol";
import { applySavedProxy } from "./proxy";
import { LOGIN_LAUNCH_ARG, runtimeControls } from "./runtime";
import { parseServerArgs } from "./server-mode";
import { configureSessionDefaults } from "./session-config";
import {
  acquireSingleInstanceLock,
  isProcessAlive,
  singletonLockHolder,
} from "./single-instance";
import {
  logStartupTiming,
  markStartup,
  watchMainThreadStalls,
} from "./startup-timing";
import { queueTrayRefresh } from "./tray";
import { setUpdateInstallPreparation } from "./update-restart";
import { registerAutoUpdater, updateInstallsOnQuit } from "./updater";
import {
  beginQuit,
  createWindow,
  focusedOrMain,
  getMainWindow,
  handleActivate,
  hasTray,
  initTray,
  isCloseToTrayEnabled,
  openLibraryWindow,
  setCloseToTray,
  summonMainWindow,
} from "./window";

/** Before any Electron setup: a legacy `Pond --mcp` config becomes the plain Node `pond-mcp` server here. */
handOffMcpToLauncher(app.isPackaged);

markStartup("modules-loaded");

/** Force app.name before any menu/dock work; dev falls back to "Electron" otherwise. */
app.setName("Pond");
disableMenuActionImages();
limitSharpMemory();
applyChromiumMemoryLimits(app.commandLine);

if (process.env.POND_SANDBOX) {
  const sandbox = sandboxAppPaths(process.env.POND_SANDBOX);
  /** setPath does not create directories, and Chromium expects sessionData to exist. */
  for (const name of ["userData", "sessionData", "logs", "home"] as const) {
    mkdirSync(sandbox[name], { recursive: true });
    app.setPath(name, sandbox[name]);
  }
}
if (process.platform === "darwin") {
  app.setAboutPanelOptions({
    applicationName: "Pond",
    applicationVersion: app.getVersion(),
    copyright: "Copyright © 2026 Raphael Salaja",
  });
}

if (process.platform === "win32") app.setAppUserModelId("so.pond.desktop");

const logFile = resolveLogFile(app);
if (logFile) log.transports.file.resolvePathFn = () => logFile;
else log.transports.file.level = false;
log.initialize();
/** The window forwards its console warnings here, so echoing main's log back into that console would loop forever. */
log.transports.ipc.level = false;
if (!consoleLoggingEnabled(process.argv)) {
  log.transports.console.level = false;
}
log.info("[pond] main starting", {
  version: app.getVersion(),
  platform: process.platform,
});

const wantsMcp = process.argv.includes("--mcp");
const serverArgs = parseServerArgs(process.argv);
if (serverArgs && !serverArgs.ok) {
  process.stderr.write(`[pond server] ${serverArgs.error}\n`);
  process.exit(2);
}
/** Set when Pond runs as a headless server: it opens no window and serves its API over HTTP. */
const serverMode = serverArgs?.options ?? null;
let headlessServer: RunningServer | null = null;
/** Each MCP client spawns its own headless process, and none of them ever opens a window, so none needs a GPU process. */
if (wantsMcp) {
  const sessionData = createMcpSessionData({
    userData: app.getPath("userData"),
    appSessionData: app.getPath("sessionData"),
  });
  app.setPath("sessionData", sessionData.path);
  process.once("exit", sessionData.remove);
}
if (wantsMcp || serverMode) {
  app.disableHardwareAcceleration();
  app.dock?.hide();
} else if (hardwareAccelerationOff(app.getPath("userData"))) {
  app.disableHardwareAcceleration();
}
const initialDeepLink = deepLinkArg(process.argv);

let nativeServer: NetServer | null = null;
let safariServer: NetServer | null = null;
let signalRendererReady: (() => void) | null = null;
const rendererReady = new Promise<void>((resolve) => {
  signalRendererReady = resolve;
});
ipcMain.once(IPC.rendererReady, () => {
  markStartup("renderer-ready");
  logStartupTiming();
  signalRendererReady?.();
  signalRendererReady = null;
});

const broadcastSyncStatus = (status: SyncStatusUpdate): void =>
  broadcast(IPC.syncStatus, status);

registerScheme();

const singleInstanceLock = wantsMcp
  ? Promise.resolve(true)
  : acquireSingleInstanceLock({
      request: () => app.requestSingleInstanceLock(),
      waitForPredecessor:
        !app.isPackaged || process.argv.includes(RELAUNCH_ARG),
      holder: () => singletonLockHolder(app.getPath("userData")),
      isAlive: isProcessAlive,
    });
void singleInstanceLock.then((acquired) => {
  if (!acquired) {
    log.warn("[pond] another Pond instance holds the lock; quitting");
    if (serverMode) {
      process.stderr.write(
        "[pond server] Pond is already running with this data folder. Quit it, or set POND_SANDBOX to a separate folder for the server.\n",
      );
      app.exit(1);
      return;
    }
    app.quit();
    return;
  }
  if (!wantsMcp) {
    /** Linux updates install inside `quit` listeners and may wait for a password, so the deadline starts after the last one. */
    app.once("quit", () =>
      process.nextTick(armExitWatchdog, {
        onError: (error: Error) =>
          log.warn("[pond] exit watchdog failed to start", error),
      }),
    );
  }
  /** The server never takes over `pond://` links from the app. */
  if (serverMode) return;
  const protocolMode = protocolRegistration({
    platform: process.platform,
    hasInstanceLock: acquired,
    sandboxed: Boolean(process.env.POND_SANDBOX),
    defaultApp: Boolean(process.defaultApp),
  });
  if (protocolMode === "development") {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient("pond", process.execPath, [
        resolvePath(process.argv[1] ?? ""),
      ]);
    }
  } else if (protocolMode === "packaged") {
    app.setAsDefaultProtocolClient("pond");
  }
});

app.on("open-url", (event, url) => {
  event.preventDefault();
  if (serverMode) return;
  const destination = handleDeepLink(url, getMainWindow());
  if (app.isReady() && destination === "library") void openLibraryWindow();
});

let started = false;
/** Set once startup has decided on the initial window and IPC is registered. */
let launched = false;
let quitPrepared = false;
let quitPreparing = false;

app.on("second-instance", (_event, argv) => {
  /** Showing a window while quitting cancels the quit, and this instance would keep the lock. */
  if (quitPreparing || serverMode) return;
  if (!launched) {
    /** Too early to open a window; the initial window picks up the stored link. */
    const url = deepLinkArg(argv);
    if (url) handleDeepLink(url, null);
    return;
  }
  handleSecondInstance(argv, {
    handleDeepLink,
    getMainWindow,
    openLibraryWindow,
  });
});

const flushDroppedFiles = () =>
  void flushOpenFiles({ openLibraryWindow, getMainWindow }).catch(
    (cause: unknown) => log.error("[pond] open-file import failed", cause),
  );

/** macOS sends files dropped on the Dock icon here, also when they launch Pond. */
app.on("open-file", (event, path) => {
  event.preventDefault();
  queueOpenFile(path);
  if (launched && !quitPreparing) setImmediate(flushDroppedFiles);
});

void app
  .whenReady()
  .then(async () => {
    if (!(await singleInstanceLock) || quitPreparing) {
      return;
    }
    started = true;
    markStartup("app-ready");
    if (
      process.platform === "darwin" &&
      !app.isPackaged &&
      !wantsMcp &&
      !serverMode
    ) {
      const { applyAppIcon } = await import("./core/app-icon");
      await applyAppIcon(DEFAULT_APP_ICON);
    }

    if (serverMode?.library) {
      const { openServerLibrary } = await import("./server-mode-start");
      if (!openServerLibrary(serverMode.library)) return;
    }
    const paths = await openActiveLibrary();
    if (!paths) return;
    log.info("[pond] paths", paths);
    const initialDestination = initialDeepLink
      ? handleDeepLink(initialDeepLink, getMainWindow())
      : undefined;

    configureSessionDefaults();

    registerProtocol();

    if (wantsMcp) {
      if (process.platform === "darwin" && app.isPackaged) {
        /** macOS sends a click on Pond to any running copy, this headless one included, and gives it a Dock icon. */
        app.on("activate", () => {
          app.dock?.hide();
          openAppInstance({
            execPath: process.execPath,
            onError: (error) =>
              log.error("[pond] could not open Pond from MCP", error),
          });
        });
      }
      try {
        const { startPondMcp } = await import("./core/agent/mcp");
        await startPondMcp(app.getVersion(), () => app.quit());
      } catch (error) {
        log.error("[pond mcp] server failed to start", error);
        app.exit(1);
      }
      return;
    }

    if (serverMode) {
      const { startServerMode } = await import("./server-mode-start");
      headlessServer = await startServerMode(serverMode);
      return;
    }

    registerIpc();
    startMachinePace();
    if (!process.env.POND_SANDBOX) {
      registerAutoUpdater();
    }
    subscribePrefs((prefs) => broadcast(IPC.prefsChanged, prefs));
    syncHardwareAcceleration({
      userData: app.getPath("userData"),
      getPrefs,
      subscribePrefs,
    });
    void applySavedProxy({
      getPrefs,
      setProxy: (config) => session.defaultSession.setProxy(config),
    }).catch((cause: unknown) => {
      log.warn("[pond] couldn't apply the saved proxy", cause);
    });
    registerCombineImagesWindowIpc();
    registerFileRingOverlayIpc();
    registerQuickCaptureIpc();
    const menuPrefs = await getPrefs();
    installAppMenu({
      shortcuts: menuPrefs.shortcuts,
      focusedOrMain,
      openLibraryWindow,
    });

    ipcMain.on(IPC.menuRecents, (_event, entries: Array<RecentMenuEntry>) => {
      setMenuRecents(Array.isArray(entries) ? entries : []);
    });

    /** Electron reports login items on macOS and Windows only; Linux uses the XDG entry's flag. */
    const loginItem =
      process.platform === "linux" ? null : app.getLoginItemSettings();
    const launchPrefs = await getPrefs().catch(() => null);
    const wantsLaunchHidden = launchPrefs?.window.launchHidden === true;
    setCloseToTray(launchPrefs?.window.closeToTray === true);
    const launchedHidden = resolveLaunchHidden({
      platform: process.platform,
      requested:
        wantsLaunchHidden ||
        loginItem?.wasOpenedAtLogin === true ||
        ((process.platform === "win32" || process.platform === "linux") &&
          process.argv.includes(LOGIN_LAUNCH_ARG)),
      trayEnabled: launchPrefs?.quickCapture.menuBarIcon !== false,
    });
    if (shouldOpenInitialWindow(launchedHidden, initialDestination)) {
      /**
       * Open the index while the renderer parses and runs its bundle; its first queries wait on it.
       * The open is synchronous on this thread, so it starts once the window has shown its boot
       * screen rather than holding up `ready-to-show`.
       */
      app.once("browser-window-created", (_event, win) => {
        win.once("ready-to-show", () => {
          getDb().catch((cause: unknown) => {
            log.warn("[pond] early index open failed; retrying", cause);
          });
        });
      });
      await createWindow();
    } else {
      void settleDockAfterClose();
    }
    closeMissingLibraryWindow();
    launched = true;
    app.on("activate", () => void handleActivate());
    flushDroppedFiles();
    watchMainThreadStalls();

    const [tokenResult, dbResult] = await Promise.allSettled([
      ensureIngestToken(),
      getDb(),
    ]);
    if (tokenResult.status === "rejected") {
      log.error("[pond] ingest token init failed", tokenResult.reason);
    }
    if (dbResult.status === "rejected") {
      log.error("[pond] db init failed", dbResult.reason);
    } else {
      markSaveLinksReady();
    }

    void postLaunchInit().catch((cause: unknown) =>
      log.error("[pond] post-launch init failed", cause),
    );
  })
  .catch((cause: unknown) => {
    log.error("[pond] launch failed", cause);
    /** Without a window, this process would only hold the lock that stops Pond from opening again. */
    if (!launched) app.quit();
  });

async function openActiveLibrary(): Promise<PondPaths | null> {
  try {
    const pointer = readLibraryPointer();
    if (pointer && !existsSync(pointer)) {
      log.warn("[pond] Library is missing", pointer);
      if (wantsMcp || serverMode) {
        app.exit(1);
        return null;
      }
      if (!(await recoverMissingLibrary(pointer))) {
        app.exit(0);
        return null;
      }
    }
    ensureDefaultLibrary();
    return resolvePaths();
  } catch (error) {
    if (!(error instanceof LibraryMetadataError)) throw error;
    log.error("[pond] Library metadata is unreadable", error.file, error.cause);
    if (wantsMcp || serverMode) app.exit(1);
    else await recoverUnreadableLibrary(error);
    return null;
  }
}

async function postLaunchInit(): Promise<void> {
  if (!process.env.POND_SANDBOX) {
    await registerSummonHotkey();
  }

  watchLibraryFolder();

  try {
    await syncLibraryRootMetadata();
    if (existsSync(libraryRoot())) {
      snapshotBundleJsons();
    }
  } catch (error) {
    log.warn("[pond] recording active library failed", error);
  }

  try {
    await hydrateTagsFromBundle();
  } catch (error) {
    log.warn("[pond] tags.json hydrate failed", error);
  }

  void startDeferredMaintenance();

  try {
    if (!process.env.POND_SANDBOX) {
      await runtimeControls.startHttpServer();
    }
  } catch (error) {
    log.error("[pond] http server failed to start", error);
  }

  try {
    nativeServer = await startNativeServer();
  } catch (error) {
    log.error("[pond] native host failed to start", error);
  }
  /** Only a signed build carries the App Group entitlement that opens the shared container. */
  if (
    process.platform === "darwin" &&
    app.isPackaged &&
    !process.env.POND_SANDBOX
  ) {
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
  if (!process.env.POND_SANDBOX) {
    try {
      await writeNativeHostManifests();
    } catch (error) {
      log.error("[pond] native host registration failed", error);
    }
  }

  await restoreInterruptedScreenshotThemes().catch((cause: unknown) =>
    log.warn("[pond] screenshot theme restore failed", cause),
  );
  await recoverInterruptedSyncs().catch((cause: unknown) =>
    log.warn("[pond] interrupted-sync recovery failed", cause),
  );
  registerTrashCron();
  registerInboxSnoozeCron();
  registerShareLinkExpiryCron();
  registerYtDlpUpdateCron();
  registerSyncCron();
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
  void startAutoImport().catch((cause: unknown) =>
    log.warn("[pond] auto-import failed to start", cause),
  );

  await initTray();
  registerSyncActionListener(() => queueTrayRefresh());
  startFishRoutines({ onSyncAction: registerSyncActionListener });

  void runtimeControls
    .applyPrefsAtRuntime()
    .catch((cause: unknown) =>
      log.warn("[pond] applyPrefsAtRuntime failed", cause),
    );

  subscribeToSyncStatus(broadcastSyncStatus);
}

async function startDeferredMaintenance(): Promise<void> {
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

app.on("window-all-closed", () => {
  /** The server only opens hidden capture windows, and closing the last of them must not end it. */
  if (serverMode) return;
  if (process.platform === "darwin") {
    void settleDockAfterClose();
    return;
  }
  if (
    shouldStayResident({
      platform: process.platform,
      closeToTray: isCloseToTrayEnabled(),
      hasTray: hasTray(),
    })
  ) {
    return;
  }
  app.quit();
});

const SERVER_CLOSE_MS = 3000;
const QUIT_STALL_MS = 5000;

function withDeadline(work: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out after ${ms}ms`)),
      ms,
    );
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

if (process.platform === "win32") {
  /** Windows ends the session without emitting before-quit, so flush what cannot be rebuilt. */
  app.on("browser-window-created", (_event, win) => {
    win.once("session-end", () => {
      beginQuit();
      void releaseReconcilerForQuit().catch((cause: unknown) =>
        log.warn("[pond] queue release failed", cause),
      );
      killTrackedProcessTrees();
      try {
        flushGovernor();
      } catch (error) {
        log.warn("[pond] governor flush failed", error);
      }
      void flushTagsDump().catch((cause: unknown) =>
        log.warn("[pond] tags.json flush failed", cause),
      );
    });
  });
}

let quitPreparation: Promise<void> | null = null;

function armQuitStall(): void {
  /** Everything is flushed by now; a window that refuses to close must not keep Pond running. */
  setTimeout(() => {
    log.warn("[pond] quit stalled; exiting");
    app.exit(0);
  }, QUIT_STALL_MS).unref();
}

async function shutdownForQuit(): Promise<void> {
  stopLibraryBackgroundWork();
  globalShortcut.unregisterAll();
  try {
    await waitForLibraryLocationChanges();
    await stopAutoImport();
    await stopLibraryTransfers();
  } catch (error) {
    log.warn("[pond] auto import shutdown failed", error);
  }
  try {
    await releaseReconcilerForQuit();
  } catch (error) {
    log.warn("[pond] queue release failed", error);
  }
  try {
    await flushTagsDump();
  } catch (error) {
    log.warn("[pond] tags.json flush failed", error);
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
  } catch (error) {
    log.warn("[pond] native host close failed", error);
  }
  try {
    await withDeadline(
      headlessServer?.close() ?? Promise.resolve(),
      SERVER_CLOSE_MS,
    );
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

/** Marks the app quitting first, so a later `quitAndInstall` close is not cancelled. */
function prepareQuit(): Promise<void> {
  if (quitPrepared) return Promise.resolve();
  if (quitPreparation) return quitPreparation;
  quitPreparing = true;
  beginQuit();
  quitPreparation = shutdownForQuit().then(
    () => {
      log.info("[pond] quit prepared");
      quitPrepared = true;
    },
    (cause: unknown) => {
      log.warn("[pond] quit preparation failed", cause);
      quitPrepared = true;
    },
  );
  return quitPreparation;
}

setUpdateInstallPreparation(prepareQuit);

app.on("before-quit", (event) => {
  if (quitPrepared) {
    return;
  }
  if (!started) {
    quitPreparing = true;
    return;
  }
  event.preventDefault();
  if (quitPreparing) {
    return;
  }
  void prepareQuit().then(() => {
    armQuitStall();
    app.quit();
  });
});
