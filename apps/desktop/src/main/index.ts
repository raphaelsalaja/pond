import { existsSync, mkdirSync } from "node:fs";
import { flushCompileCache } from "node:module";
import { resolve as resolvePath } from "node:path";
import { app, ipcMain, session } from "electron";
import log from "electron-log/main.js";
import { DEFAULT_APP_ICON } from "../shared/app-icons";
import { IPC } from "../shared/constants";
import type { RecentMenuEntry } from "../shared/constants";
import { sandboxAppPaths } from "./app-paths";
import { createMcpSessionData } from "./core/agent/mcp-session-data";
import { registerCombineImagesWindowIpc } from "./core/combine-images-window";
import { ensureDefaultLibrary } from "./core/ensure-default-library";
import { startMachinePace } from "./core/machine-pace";
import { getPrefs, subscribePrefs } from "./core/prefs";
import { tellWindowsOfPrefs } from "./core/prefs-windows";
import { openLibrary, setLibraryHost } from "./db";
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
import { syncInterfaceLocale } from "./interface-locale";
import { registerIpc } from "./ipc";
import { loadQueryRegistry } from "./ipc/queries";
import { ensureIngestToken } from "./keychain";
import { broadcastEverywhere } from "./lib/broadcast";
import { applyChromiumMemoryLimits } from "./lib/chromium-memory";
import { armExitWatchdog } from "./lib/exit-watchdog";
import { LibraryMetadataError } from "./lib/library-id";
import { readLibraryPointer } from "./lib/library-pointer";
import { disableMenuActionImages } from "./lib/menu-action-images";
import { openAppInstance } from "./lib/open-app-instance";
import { RELAUNCH_ARG } from "./lib/relaunch";
import {
  recoverMissingLibrary,
  recoverUnreadableLibrary,
} from "./library-recovery";
import {
  consoleLoggingEnabled,
  LOGIN_LAUNCH_ARG,
  protocolRegistration,
  resolveLaunchHidden,
  shouldStayResident,
} from "./lifecycle";
import { resolveLogFile } from "./logging";
import { handOffMcpToLauncher } from "./mcp-handoff";
import { installAppMenu, rebuildAppMenu, setMenuRecents } from "./menu";
import { closeMissingLibraryWindow } from "./missing-library-window";
import { flushOpenFiles, queueOpenFile } from "./open-files";
import { resolvePaths } from "./paths";
import type { PondPaths } from "./paths";
import { registerProtocol, registerScheme } from "./protocol";
import { applySavedProxyToSessions, proxySessions } from "./proxy";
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
import { registerAutoUpdater } from "./updater";
import {
  beginQuit,
  commandWindow,
  createWindow,
  getMainWindow,
  handleActivate,
  hasTray,
  initTray,
  isCloseToTrayEnabled,
  openCommandWindow,
  openLibraryWindow,
  setCloseToTray,
} from "./window";

/** Before any Electron setup: a legacy `Pond --mcp` config becomes the plain Node `pond-mcp` server here. */
handOffMcpToLauncher();

markStartup("modules-loaded");

/** Force app.name before any menu/dock work; dev falls back to "Electron" otherwise. */
app.setName("Pond");
disableMenuActionImages();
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
/** An MCP server only visits the Library; the window and the server keep it. */
if (!wantsMcp) setLibraryHost(serverMode ? "server" : "app");
if (wantsMcp || serverMode) {
  app.disableHardwareAcceleration();
  app.dock?.hide();
} else if (hardwareAccelerationOff(app.getPath("userData"))) {
  app.disableHardwareAcceleration();
}
const initialDeepLink = deepLinkArg(process.argv);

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

const importServices = () => import("./background-services");
let servicesLoading: ReturnType<typeof importServices> | null = null;
/** Set once the services have loaded, for the Windows session end, which cannot wait for a load. */
let flushServicesNow: (() => void) | null = null;
/** Servers, crons, sync and the queue load after the first window or tray, off the launch path. */
function loadServices(): ReturnType<typeof importServices> {
  servicesLoading ??= importServices().then((module) => {
    flushServicesNow = module.flushForSessionEnd;
    return module;
  });
  return servicesLoading;
}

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

/** Account and scraper partitions need the saved proxy too, including those opened later. */
app.on("session-created", (ses) => proxySessions.track(ses));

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
    subscribePrefs(tellWindowsOfPrefs);
    syncHardwareAcceleration({
      userData: app.getPath("userData"),
      getPrefs,
      subscribePrefs,
    });
    void applySavedProxyToSessions(getPrefs, session.defaultSession).catch(
      (cause: unknown) => {
        log.warn("[pond] couldn't apply the saved proxy", cause);
      },
    );
    registerCombineImagesWindowIpc();
    const menuPrefs = await getPrefs();
    syncInterfaceLocale({
      prefs: menuPrefs,
      subscribePrefs,
      preferredLanguages: () => app.getPreferredSystemLanguages(),
      onChange: (locale) => {
        rebuildAppMenu();
        queueTrayRefresh();
        broadcastEverywhere(IPC.interfaceLocaleChanged, locale);
      },
    });
    installAppMenu({
      shortcuts: menuPrefs.shortcuts,
      focusedOrMain: commandWindow,
      openLibraryInNewWindow: () => {
        void import("./library-windows")
          .then(({ pickLibraryForNewWindow }) => pickLibraryForNewWindow())
          .catch((cause: unknown) =>
            log.warn("[pond] opening a Library window failed", cause),
          );
      },
      openLibraryWindow: openCommandWindow,
    });

    ipcMain.on(IPC.menuRecents, (_event, entries: Array<RecentMenuEntry>) => {
      setMenuRecents(Array.isArray(entries) ? entries : []);
    });

    /** Electron reports login items on macOS and Windows only; Linux uses the XDG entry's flag. */
    const loginItem =
      process.platform === "linux" ? null : app.getLoginItemSettings();
    const launchPrefs = await getPrefs().catch(() => null);
    const wantsLaunchHidden = launchPrefs?.window.launchHidden === true;
    const trayEnabled = launchPrefs?.quickCapture.menuBarIcon !== false;
    setCloseToTray(launchPrefs?.window.closeToTray === true);
    const launchedHidden = resolveLaunchHidden({
      platform: process.platform,
      requested:
        wantsLaunchHidden ||
        loginItem?.wasOpenedAtLogin === true ||
        ((process.platform === "win32" || process.platform === "linux") &&
          process.argv.includes(LOGIN_LAUNCH_ARG)),
      trayEnabled,
    });
    if (shouldOpenInitialWindow(launchedHidden, initialDestination)) {
      /**
       * Open the index while the renderer parses and runs its bundle; its first queries wait on it.
       * The open is synchronous on this thread, so it starts once the window has shown its boot
       * screen rather than holding up `ready-to-show`.
       */
      app.once("browser-window-created", (_event, win) => {
        /** The renderer starts in its own process meanwhile, so the handlers it calls load in parallel with it. */
        setImmediate(loadWindowHandlers);
        win.once("ready-to-show", () => {
          openLibrary().catch((cause: unknown) => {
            log.warn("[pond] early index open failed; retrying", cause);
          });
        });
      });
      await createWindow();
      if (trayEnabled) void showLaunchTray();
    } else {
      void settleDockAfterClose();
      if (trayEnabled) void showLaunchTray();
      loadWindowHandlers();
    }
    closeMissingLibraryWindow();
    launched = true;
    app.on("activate", () => void handleActivate());
    flushDroppedFiles();
    watchMainThreadStalls();

    const [tokenResult, dbResult] = await Promise.allSettled([
      ensureIngestToken(),
      openLibrary(),
    ]);
    if (tokenResult.status === "rejected") {
      log.error("[pond] ingest token init failed", tokenResult.reason);
    }
    if (dbResult.status === "rejected") {
      log.error("[pond] db init failed", dbResult.reason);
    } else {
      markSaveLinksReady();
      /** After the first window and its Library are up, so nothing here can hold them back. */
      void import("./library-windows")
        .then(({ restoreLibraryWindows }) => restoreLibraryWindows())
        .catch((cause: unknown) =>
          log.warn("[pond] reopening the Library windows failed", cause),
        );
    }

    void loadServices()
      .then(({ startBackgroundServices }) =>
        startBackgroundServices(rendererReady),
      )
      /** Electron exits without the flush Node does at exit, so launch writes what it compiled once its modules have loaded. */
      .then(() => flushCompileCache())
      .catch((cause: unknown) =>
        log.error("[pond] post-launch init failed", cause),
      );
  })
  .catch((cause: unknown) => {
    log.error("[pond] launch failed", cause);
    /** Without a window, this process would only hold the lock that stops Pond from opening again. */
    if (!launched) app.quit();
  });

/** The handlers windows call reach most of main, so they load once the window is under way. */
function loadWindowHandlers(): void {
  void loadQueryRegistry().catch((cause: unknown) =>
    log.error("[pond] query handlers failed to load", cause),
  );
  void Promise.all([
    import("./ipc/file-ring-overlay"),
    import("./ipc/quick-capture-overlay"),
  ])
    .then(([fileRing, quickCapture]) => {
      fileRing.registerFileRingOverlayIpc();
      quickCapture.registerQuickCaptureIpc();
    })
    .catch((cause: unknown) =>
      log.error("[pond] overlay handlers failed to load", cause),
    );
}

/** The menu bar icon comes up with the window, or alone when Pond launches hidden at login. */
async function showLaunchTray(): Promise<void> {
  await initTray();
  /** A launch to the menu bar has no renderer to report its marks. */
  if (!getMainWindow()) logStartupTiming();
}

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

const QUIT_STALL_MS = 5000;

if (process.platform === "win32") {
  /** Windows ends the session without emitting before-quit, so flush what cannot be rebuilt. */
  app.on("browser-window-created", (_event, win) => {
    win.once("session-end", () => {
      beginQuit();
      if (flushServicesNow) flushServicesNow();
      else void loadServices().then((loaded) => loaded.flushForSessionEnd());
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
  /** Server and MCP launches never load the services but still start parts of them, so quit always stops them. */
  const { stopBackgroundServices } = await loadServices();
  await stopBackgroundServices(
    () => headlessServer?.close() ?? Promise.resolve(),
  );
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
