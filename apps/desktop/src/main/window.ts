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
import { followTextSize } from "./lib/follow-text-size";
import { lockRendererZoom } from "./lib/lock-renderer-zoom";
import { resolveMainOut, resolvePreload } from "./lib/resolve-preload";
import { systemLocale } from "./lib/system-locale";
import { shouldStayResident } from "./lifecycle";
import { markStartup } from "./startup-timing";
import { resolveTheme } from "./theme";
import { ensureTray, isTrayVisible } from "./tray";

import { inLibraryBeside } from "./core/open-library";
import {
  besideLibraryOfWindow,
  focusedBesideLibrary,
  forgetWindowLibrary,
  noteLibraryWindowFocused,
  showLibraryInWindow,
} from "./lib/window-libraries";
import { mainWindowState, secondWindows } from "./window-state";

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
  return isTrayVisible();
}

/** Whether the app is on its way out, when a window that closes was not closed by the person. */
export function isAppQuitting(): boolean {
  return isQuitting;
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

/**
 * Opens a window on a Library that is open beside the first window's. The window is built
 * inside that Library, so its theme, size and place are that Library's own. `onClosed` is
 * told which Library the window showed last, for it may have switched to another.
 */
export function createSecondWindow(
  libraryId: string,
  events: SecondWindowEvents,
): Promise<BrowserWindow> {
  return inLibraryBeside(libraryId, () =>
    buildLibraryWindow({ libraryId, ...events }),
  );
}

interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SecondWindowEvents {
  onClosed: (libraryId: string) => void;
  onFocused: (libraryId: string) => void;
  /** Where the window was when this Library last had one, if it had. */
  bounds: WindowBounds | null;
  /** The window was moved or resized. Its place is kept apart from the first window's. */
  onMoved: (libraryId: string, bounds: WindowBounds) => void;
}

/** A second window opens a little down and right of the first, so neither hides the other. */
const CASCADE_OFFSET = 28;

function cascadedBounds(): WindowBounds | null {
  const first = mainWindowState.current;
  if (!first || first.isDestroyed()) return null;
  const { x, y, width, height } = first.getBounds();
  const step = CASCADE_OFFSET * (secondWindows.size + 1);
  return { x: x + step, y: y + step, width, height };
}

async function buildLibraryWindow(
  second?: SecondWindowEvents & { libraryId: string },
): Promise<BrowserWindow> {
  const isMac = process.platform === "darwin";

  const shellHint = await resolveShellHint();
  const prefs = await getPrefs().catch(() => null);
  /**
   * The first window's place is kept in the app's settings. A second window has its own,
   * kept with the windows to reopen, and without one opens the size of the first, a
   * little down and right of it.
   */
  const kept = second ? second.bounds : (prefs?.window.bounds ?? null);
  const restored =
    usableWindowBounds(prefs?.window.restorePosition ? kept : null) ??
    (second ? usableWindowBounds(cascadedBounds()) : null);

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
  const contentsId = win.webContents.id;
  /** What a window's own events do runs in the Library it shows: Electron starts them in none. */
  const inItsLibrary = <T>(run: () => Promise<T>): Promise<T> => {
    const shown = besideLibraryOfWindow(contentsId);
    return shown === undefined ? run() : inLibraryBeside(shown, run);
  };
  if (second) {
    /** Marked before the page loads, so its first call already runs in its own Library. */
    showLibraryInWindow(contentsId, second.libraryId);
    secondWindows.set(second.libraryId, win);
    win.once("closed", () => {
      const shown = besideLibraryOfWindow(contentsId) ?? second.libraryId;
      forgetWindowLibrary(contentsId);
      if (secondWindows.get(shown) === win) secondWindows.delete(shown);
      second.onClosed(shown);
      if (!isQuitting) void settleDockAfterClose();
    });
  } else {
    markStartup("window-created");
    mainWindowState.current = win;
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
  }
  appliedMaterial.set(win, material);
  /** What belongs to the whole app acts on the Library whose window was focused last. */
  win.on("focus", () => {
    noteLibraryWindowFocused(contentsId);
    const shown = besideLibraryOfWindow(contentsId);
    if (shown !== undefined) second?.onFocused(shown);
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
  const windowPrefs = {
    getPrefs: () => inItsLibrary(getPrefs),
    subscribePrefs,
  };
  followInterfaceZoom(
    win.webContents,
    second ? windowPrefs : { getPrefs, subscribePrefs },
  );
  followTextSize(
    win.webContents,
    second ? windowPrefs : { getPrefs, subscribePrefs },
  );

  hardenArchiveWebviews(win);
  attachEditableContextMenu(win.webContents);

  win.on("ready-to-show", () => {
    if (!second) markStartup("window-shown");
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
      if (second) {
        second.onMoved(
          besideLibraryOfWindow(contentsId) ?? second.libraryId,
          b,
        );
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
    /** A link that arrived before any window was up is for the first window. */
    const route = second ? null : consumePendingDeepLink();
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

  if (!second) void applyPreferredAppIcon(prefs?.window);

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

/** The second window focused last, while the Library window focused last is still one of them. */
function focusedSecondWindow(): BrowserWindow | null {
  const libraryId = focusedBesideLibrary();
  const win = libraryId === null ? undefined : secondWindows.get(libraryId);
  return win && !win.isDestroyed() ? win : null;
}

function present(win: BrowserWindow): BrowserWindow {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}

/** Brings forward the Library window a command from the menus is for: the one focused last. */
export async function openCommandWindow(): Promise<void> {
  const second = focusedSecondWindow();
  if (second) present(second);
  else await openLibraryWindow();
}

/** The Library window a command from the menus is for, brought forward. */
export function commandWindow(): BrowserWindow | null {
  const second = focusedSecondWindow();
  return second ? present(second) : focusedOrMain();
}

function focusedOrMain(): BrowserWindow | null {
  const target = mainWindowState.current;
  if (!target || target.isDestroyed()) return null;
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  return target;
}

/** The Library window that has the keyboard now: the first, or one that shows a second Library. */
export function focusedLibraryWindow(): BrowserWindow | null {
  const windows = [mainWindowState.current, ...secondWindows.values()];
  return (
    windows.find((win) => win && !win.isDestroyed() && win.isFocused()) ?? null
  );
}

export async function runLibraryMenuAction(id: MenuActionId): Promise<void> {
  await openCommandWindow();
  commandWindow()?.webContents.send(IPC.menuAction, {
    id,
    source: "menu",
  });
}

export async function initTray(): Promise<void> {
  try {
    await ensureTray({
      onOpenLibrary: openLibraryWindow,
      onOpenSettings: async () => {
        await openCommandWindow();
        commandWindow()?.webContents.send(IPC.nav, "/settings");
      },
      onOpenDownloads: async () => {
        await openCommandWindow();
        commandWindow()?.webContents.send(IPC.nav, "/downloads");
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
