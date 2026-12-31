import { BrowserWindow, nativeTheme, screen } from "electron";
import {
  COMBINE_IMAGES_WINDOW_IPC,
  CombineImagesDropSchema,
  CombineImagesWindowOpenSchema,
  isCombineImagesZoomAction,
} from "../../shared/combine-images-contracts";
import type {
  CombineImagesWindowLoad,
  CombineImagesWindowOpen,
} from "../../shared/combine-images-contracts";
import { messages } from "../../shared/i18n";
import { attachEditableContextMenu } from "../context-menu";
import { inWindowLibrary, safeHandle } from "../ipc/helpers";
import {
  detachedWindowChrome,
  detachedWindowTitle,
} from "../lib/detached-window-chrome";
import { followInterfaceZoom } from "../lib/follow-interface-zoom";
import { followTextSize } from "../lib/follow-text-size";
import { lockRendererZoom } from "../lib/lock-renderer-zoom";
import { resolveMainOut, resolvePreload } from "../lib/resolve-preload";
import {
  besideLibraryOfWindow,
  followWindowLibrary,
  forgetWindowLibrary,
} from "../lib/window-libraries";
import { getPrefs, subscribePrefs } from "./prefs";
import { resolveSaveDrop } from "./save-drag-session";

const t = messages("dialogs");

/**
 * One Combine Images window for the app. It works in the Library of the window that opened
 * it: its calls run there, and it closes with that Library.
 */
let combineWindow: BrowserWindow | null = null;
let opening: Promise<void> | null = null;
let delivered = false;
let load: CombineImagesWindowLoad = { ids: [], folderId: null, nonce: 0 };

export function combineImagesWindowOwnsSender(id: number): boolean {
  return combineWindow?.webContents.id === id;
}

async function openCombineImagesWindow(
  next: CombineImagesWindowOpen,
  openerId: number,
): Promise<void> {
  load = { ...next, nonce: load.nonce + 1 };
  if (opening) await opening;
  /** Open for another Library, it holds that one's images: it starts over for this one. */
  if (
    combineWindow &&
    !combineWindow.isDestroyed() &&
    besideLibraryOfWindow(combineWindow.webContents.id) !==
      besideLibraryOfWindow(openerId)
  ) {
    combineWindow.destroy();
    combineWindow = null;
  }
  if (combineWindow && !combineWindow.isDestroyed()) {
    if (combineWindow.isMinimized()) {
      combineWindow.restore();
    }
    if (delivered) {
      combineWindow.webContents.send(COMBINE_IMAGES_WINDOW_IPC.load, load);
    }
    combineWindow.show();
    combineWindow.focus();
    return;
  }
  delivered = false;
  opening = createCombineImagesWindow(openerId).finally(() => {
    opening = null;
  });
  await opening;
}

/** App menu zoom accelerators would otherwise focus the Library and zoom its grid. */
export function routeCombineImagesZoom(id: string): boolean {
  const focused = BrowserWindow.getFocusedWindow();
  if (!focused || focused !== combineWindow || !isCombineImagesZoomAction(id)) {
    return false;
  }
  focused.webContents.send(COMBINE_IMAGES_WINDOW_IPC.zoom, id);
  return true;
}

/** Closes the window when it works in the Library the first window shows, which is changing. */
export function closeCombineImagesWindow(): void {
  if (!combineWindow || combineWindow.isDestroyed()) return;
  if (besideLibraryOfWindow(combineWindow.webContents.id) !== undefined) return;
  combineWindow.close();
}

/** Closes the window when it works in this Library, whose own window closed. */
export function closeCombineImagesWindowOf(libraryId: string): void {
  if (!combineWindow || combineWindow.isDestroyed()) return;
  if (besideLibraryOfWindow(combineWindow.webContents.id) !== libraryId) return;
  combineWindow.close();
}

async function createCombineImagesWindow(openerId: number): Promise<void> {
  const display = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint(),
  ).workArea;
  const width = Math.min(1080, display.width);
  const height = Math.min(720, display.height);
  const win = new BrowserWindow({
    ...detachedWindowChrome(),
    title: detachedWindowTitle(t("combineImagesWindowTitle")),
    width,
    height,
    x: display.x + Math.round((display.width - width) / 2),
    y: display.y + Math.round((display.height - height) / 2),
    minWidth: Math.min(860, width),
    minHeight: Math.min(560, height),
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
    webPreferences: {
      preload: resolvePreload("combine-images.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  combineWindow = win;
  /** Marked before the page loads, so its first call already runs in its opener's Library. */
  const pageId = win.webContents.id;
  followWindowLibrary(pageId, openerId);
  lockRendererZoom(win.webContents);
  followInterfaceZoom(win.webContents, { getPrefs, subscribePrefs });
  followTextSize(win.webContents, { getPrefs, subscribePrefs });
  attachEditableContextMenu(win.webContents);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.once("ready-to-show", () => {
    win.show();
    win.focus();
  });
  win.once("closed", () => {
    forgetWindowLibrary(pageId);
    if (combineWindow !== win) return;
    combineWindow = null;
    delivered = false;
  });
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  try {
    if (devUrl) {
      await win.loadURL(
        new URL("combine-images.html", `${devUrl}/`).toString(),
      );
    } else {
      await win.loadFile(resolveMainOut("../renderer/combine-images.html"));
    }
  } catch (error) {
    win.destroy();
    throw error;
  }
}

function assertOwner(id: number): void {
  if (!combineImagesWindowOwnsSender(id)) {
    throw new Error("Not a Combine Images window");
  }
}

export function registerCombineImagesWindowIpc(): void {
  safeHandle(
    COMBINE_IMAGES_WINDOW_IPC.open,
    async (event, input: CombineImagesWindowOpen) => {
      await openCombineImagesWindow(
        CombineImagesWindowOpenSchema.parse(input),
        event.sender.id,
      );
    },
  );
  safeHandle(COMBINE_IMAGES_WINDOW_IPC.ready, (event) => {
    assertOwner(event.sender.id);
    delivered = true;
    return load;
  });
  safeHandle(
    COMBINE_IMAGES_WINDOW_IPC.resolveDrop,
    inWindowLibrary((event, paths: ReadonlyArray<string>) => {
      assertOwner(event.sender.id);
      return resolveSaveDrop(CombineImagesDropSchema.parse(paths));
    }),
  );
  safeHandle(COMBINE_IMAGES_WINDOW_IPC.close, (event) => {
    assertOwner(event.sender.id);
    combineWindow?.close();
  });
}
