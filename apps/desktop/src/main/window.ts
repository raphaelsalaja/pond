import type { Prefs, WindowMaterial } from "@pond/schema/db";
import type { BrowserWindowConstructorOptions } from "electron";
import { BrowserWindow, nativeTheme, shell } from "electron";
import log from "electron-log/main.js";
import { DEFAULT_APP_ICON } from "../shared/app-icons";
import { IPC } from "../shared/constants";
import type { MenuActionId } from "../shared/constants";
import { SHELL_HINT_ARG } from "../shared/shell-hint";
import type { ShellHint } from "../shared/shell-hint";
import { SYSTEM_LOCALE_ARG } from "../shared/system-locale";
import {
  collectGarbage,
  createClosedWindowMemory,
} from "./closed-window-memory";
import { attachEditableContextMenu } from "./context-menu";
import { hardenArchiveWebviews } from "./core/archive-viewer";
import { getPrefs, setPrefs, subscribePrefs } from "./core/prefs";
import { openPreviewWindowCount } from "./core/preview-windows";
import { shrinkDbMemory } from "./database/lifecycle";
import { consumePendingDeepLink } from "./deep-link";
import { settleDockAfterClose, showDock } from "./dock";
import { createHiddenLibraryRelease } from "./hidden-library-release";
import { followInterfaceZoom } from "./lib/follow-interface-zoom";
import { lockRendererZoom } from "./lib/lock-renderer-zoom";
import { resolveMainOut, resolvePreload } from "./lib/resolve-preload";
import { systemLocale } from "./lib/system-locale";
import { shouldStayResident } from "./lifecycle";
import { markStartup } from "./startup-timing";
import { resolveTheme } from "./theme";
import { ensureTray, isTrayVisible } from "./tray";
import type { TrayHandle } from "./tray";

import { mainWindowState } from "./window-state";

let tray: TrayHandle | null = null;
let trayRefreshQueued = false;
let closeToTrayEnabled = false;
let isQuitting = false;
let nativeThemeListenerAttached = false;

const hiddenLibraryRelease = createHiddenLibraryRelease<BrowserWindow>({
  isLibraryWindow: (win) => mainWindowState.current === win,
  /** Preview windows ask the Library renderer for their next and previous Save. */
  canRelease: () =>
    !isQuitting &&
    hasTray() &&
    shouldStayResident({
      platform: process.platform,
      closeToTray: closeToTrayEnabled,
      hasTray: hasTray(),
    }) &&
    openPreviewWindowCount() === 0,
  release: (win) => {
    log.info("[pond] releasing the hidden Library renderer");
    win.destroy();
  },
});

const closedWindowMemory = createClosedWindowMemory({
  release: [shrinkDbMemory, collectGarbage],
  warn: (message) =>
    log.warn("[pond] releasing closed-window memory failed", message),
});

const MIN_WINDOW_WIDTH = 720;
const MIN_WINDOW_HEIGHT = 480;

function usableWindowBounds(
  bounds: { x: number; y: number; width: number; height: number } | null,
): { x: number; y: number; width: number; height: number } | null {
  if (!bounds) return null;
  if (bounds.width < MIN_WINDOW_WIDTH || bounds.height < MIN_WINDOW_HEIGHT) {
    return null;
  }
  return bounds;
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindowState.current;
}

/** The menu bar icon setting can remove the tray after it was created. */
export function hasTray(): boolean {
  return tray !== null && isTrayVisible();
}

export function beginQuit(): void {
  isQuitting = true;
  hiddenLibraryRelease.stop();
  closedWindowMemory.stop();
}

export function isCloseToTrayEnabled(): boolean {
  return closeToTrayEnabled;
}

export function setCloseToTray(enabled: boolean): void {
  closeToTrayEnabled = enabled;
}

export function queueTrayRefresh(): void {
  if (!tray || trayRefreshQueued) return;
  trayRefreshQueued = true;
  setTimeout(() => {
    trayRefreshQueued = false;
    void tray?.refresh();
  }, 150);
}

const CLEAR_BACKGROUND = "#00000000";
const appliedMaterial = new WeakMap<BrowserWindow, WindowMaterial | null>();

function windowMaterial(prefs: Prefs | null): WindowMaterial | null {
  if (process.platform !== "darwin" || !prefs?.window.translucent) return null;
  return prefs.window.translucentMaterial;
}

export async function syncShellChrome(): Promise<void> {
  const win = mainWindowState.current;
  if (!win || win.isDestroyed()) return;

  const [resolved, prefs] = await Promise.all([
    resolveTheme(),
    getPrefs().catch(() => null),
  ]);
  const material = windowMaterial(prefs);
  const background =
    resolved?.background ??
    (resolved?.mode === "dark" || (!resolved && nativeTheme.shouldUseDarkColors)
      ? "#000000"
      : "#ffffff");

  if (win.isDestroyed()) return;
  if (process.platform === "darwin" && appliedMaterial.get(win) !== material) {
    win.setVibrancy(material);
    appliedMaterial.set(win, material);
  }
  /** An opaque window color would cover the vibrancy material. */
  win.setBackgroundColor(material ? CLEAR_BACKGROUND : background);
}

export async function resolveShellHint(): Promise<ShellHint> {
  const resolved = await resolveTheme();
  if (!resolved) return {};
  const { mode, ...vars } = resolved;
  return { theme: mode, ...vars };
}

let openingLibraryWindow: Promise<BrowserWindow> | null = null;

export function createWindow(): Promise<BrowserWindow> {
  if (!openingLibraryWindow) {
    openingLibraryWindow = buildLibraryWindow().finally(() => {
      openingLibraryWindow = null;
    });
  }
  return openingLibraryWindow;
}

async function buildLibraryWindow(): Promise<BrowserWindow> {
  const isMac = process.platform === "darwin";

  const shellHint = await resolveShellHint();
  const prefs = await getPrefs().catch(() => null);
  const restored = usableWindowBounds(
    prefs?.window.restorePosition ? (prefs.window.bounds ?? null) : null,
  );

  const themedBackground =
    shellHint.background ||
    (shellHint.theme === "dark" ||
    (shellHint.theme !== "light" && nativeTheme.shouldUseDarkColors)
      ? "#000000"
      : "#ffffff");

  const { applyPreferredAppIcon, resolveAppIconPath } =
    await import("./core/app-icon");
  const appIcon = resolveAppIconPath(prefs?.window.appIcon ?? DEFAULT_APP_ICON);
  const material = windowMaterial(prefs);

  const options: BrowserWindowConstructorOptions = {
    width: restored?.width ?? 1280,
    height: restored?.height ?? 800,
    x: restored?.x,
    y: restored?.y,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    backgroundColor: material ? CLEAR_BACKGROUND : themedBackground,
    vibrancy: material ?? undefined,
    visualEffectState: material ? "followWindow" : undefined,
    autoHideMenuBar: true,
    titleBarStyle: isMac ? "hiddenInset" : "default",
    trafficLightPosition: isMac ? { x: 16, y: 15 } : undefined,
    webPreferences: {
      preload: resolvePreload("index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true,
      webviewTag: true,
      additionalArguments: [
        `${SHELL_HINT_ARG}${JSON.stringify(shellHint)}`,
        `${SYSTEM_LOCALE_ARG}${systemLocale() ?? ""}`,
      ],
    },
  };
  if (!isMac && appIcon) options.icon = appIcon;

  const win = new BrowserWindow(options);
  closedWindowMemory.opened();
  markStartup("window-created");
  mainWindowState.current = win;
  appliedMaterial.set(win, material);
  win.once(
    "closed",
    subscribePrefs(() => void syncShellChrome()),
  );
  win.once("closed", () => {
    if (mainWindowState.current === win) mainWindowState.current = null;
    if (!isQuitting) {
      void settleDockAfterClose();
      if (!mainWindowState.current) closedWindowMemory.closed();
    }
  });
  win.on("show", () => {
    hiddenLibraryRelease.shown(win);
    void showDock();
  });
  /** On macOS, Logi Options+ and three-finger trackpad swipes send back and forward as swipes. */
  win.on("swipe", (_event, direction) => {
    if (direction === "left") {
      win.webContents.send(IPC.navigationSwipe, "back");
    }
    if (direction === "right") {
      win.webContents.send(IPC.navigationSwipe, "forward");
    }
  });
  lockRendererZoom(win.webContents);
  followInterfaceZoom(win.webContents, { getPrefs, subscribePrefs });

  hardenArchiveWebviews(win);
  attachEditableContextMenu(win.webContents);

  win.on("ready-to-show", () => {
    markStartup("window-shown");
    win.show();
  });

  let saveBoundsTimer: NodeJS.Timeout | null = null;
  const saveBounds = () => {
    if (win.isDestroyed()) return;
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => {
      saveBoundsTimer = null;
      if (win.isDestroyed()) return;
      const b = usableWindowBounds(win.getBounds());
      if (!b) {
        return;
      }
      void setPrefs({ window: { bounds: b } }).catch((cause: unknown) =>
        log.warn("[pond] persist window bounds failed", cause),
      );
    }, 400);
  };
  win.on("resize", saveBounds);
  win.on("move", saveBounds);
  /** macOS hides the traffic lights in full screen, so the renderer drops their inset. */
  const sendFullScreen = () => {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.windowFullScreen, win.isFullScreen());
    }
  };
  win.on("enter-full-screen", sendFullScreen);
  win.on("leave-full-screen", sendFullScreen);

  win.on("close", (event) => {
    if (isQuitting) return;
    if (!closeToTrayEnabled) return;
    if (!hasTray()) return;
    if (win.isDestroyed()) return;
    if (mainWindowState.current !== win) return;
    event.preventDefault();
    win.hide();
    hiddenLibraryRelease.hidden(win);
    void settleDockAfterClose();
  });

  win.webContents.on("did-finish-load", () => {
    if (win.isDestroyed()) return;
    if (win.isFullScreen()) sendFullScreen();
    const route = consumePendingDeepLink();
    if (route) {
      win.webContents.send(IPC.nav, route);
    }
  });

  win.webContents.on(
    "did-fail-load",
    (_event, code, desc, url, isMainFrame) => {
      if (!isMainFrame) return;
      log.error("[pond] renderer did-fail-load", { code, desc, url });
    },
  );

  win.webContents.on("render-process-gone", (_event, details) => {
    log.error("[pond] renderer gone", details);
  });

  win.webContents.on("console-message", (event) => {
    const level = event.level;
    if (level !== "warning" && level !== "error") return;
    log.warn("[pond renderer]", event.message);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    /** Only hand http(s) to the OS; other schemes via openExternal are an RCE vector. */
    const isHttp = (() => {
      try {
        const u = new URL(url);
        return u.protocol === "http:" || u.protocol === "https:";
      } catch {
        return false;
      }
    })();
    if (isHttp) void shell.openExternal(url);
    else log.warn("[pond] blocked window.open for non-http(s) URL", url);
    return { action: "deny" };
  });

  const devUrl = process.env.ELECTRON_RENDERER_URL;

  win.webContents.on("will-navigate", (event, url) => {
    const allowed = (() => {
      if (devUrl && url.startsWith(devUrl)) return true;
      if (url.startsWith("file://")) return true;
      if (url.startsWith("pond://")) return true;
      if (url === "about:blank") return true;
      return false;
    })();
    if (!allowed) {
      event.preventDefault();
      log.warn("[pond] blocked navigation away from trusted origin", url);
      const u = (() => {
        try {
          return new URL(url);
        } catch {
          return null;
        }
      })();
      if (u && (u.protocol === "http:" || u.protocol === "https:")) {
        void shell.openExternal(u.toString());
      }
    }
  });
  try {
    await (devUrl
      ? win.loadURL(devUrl)
      : win.loadFile(resolveMainOut("../renderer/index.html")));
  } catch (error) {
    /** A reload can replace this load, and then the window still works. */
    const replaced =
      error instanceof Error && "code" in error && error.code === "ERR_ABORTED";
    if (!replaced) {
      /** Left in place, the broken window would be shown again instead of rebuilt. */
      if (!win.isDestroyed()) win.destroy();
      throw error;
    }
  }
  if (
    devUrl &&
    (process.env.POND_OPEN_DEVTOOLS === "1" ||
      process.env.POND_DEVTOOLS === "1")
  ) {
    win.webContents.openDevTools({ mode: "detach" });
  }

  void applyPreferredAppIcon(prefs?.window);

  if (!nativeThemeListenerAttached) {
    nativeThemeListenerAttached = true;
    nativeTheme.on("updated", () => {
      void syncShellChrome();
    });
  }

  return win;
}

async function ensureMainWindow(): Promise<BrowserWindow> {
  if (openingLibraryWindow) return openingLibraryWindow;
  if (!mainWindowState.current || mainWindowState.current.isDestroyed()) {
    return createWindow();
  }
  if (mainWindowState.current.webContents.isCrashed()) {
    mainWindowState.current.webContents.reload();
  }
  return mainWindowState.current;
}

export async function openLibraryWindow(): Promise<void> {
  const win = await ensureMainWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

export async function handleActivate(): Promise<void> {
  await showDock();
  await openLibraryWindow();
}

export function focusedOrMain(): BrowserWindow | null {
  const target = mainWindowState.current;
  if (!target || target.isDestroyed()) return null;
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  return target;
}

export async function summonMainWindow(): Promise<void> {
  const win = await ensureMainWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

export async function runLibraryMenuAction(id: MenuActionId): Promise<void> {
  await openLibraryWindow();
  mainWindowState.current?.webContents.send(IPC.menuAction, {
    id,
    source: "menu",
  });
}

export async function initTray(): Promise<void> {
  try {
    tray = await ensureTray({
      onOpenLibrary: openLibraryWindow,
      onOpenSettings: async () => {
        await openLibraryWindow();
        mainWindowState.current?.webContents.send(IPC.nav, "/settings");
      },
      onOpenDownloads: async () => {
        await openLibraryWindow();
        mainWindowState.current?.webContents.send(IPC.nav, "/downloads");
      },
      onMenuAction: runLibraryMenuAction,
    });
  } catch (error) {
    log.error(
      "[pond] failed to create tray; menu-bar icon will be unavailable",
      error,
    );
  }
}
