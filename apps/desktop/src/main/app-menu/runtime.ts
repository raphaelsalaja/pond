import { app, BrowserWindow, shell } from "electron";
import type { WebContents } from "electron";
import log from "electron-log/main.js";
import { IPC } from "../../shared/constants";
import type { MenuActionEvent, MenuActionId } from "../../shared/constants";
import { resolveShortcuts } from "../../shared/shortcuts";
import type { ShortcutId, ShortcutPreferences } from "../../shared/shortcuts";
import { routeCombineImagesZoom } from "../core/combine-images-window";
import { libraryStillOpen } from "../core/open-library";
import { reconcileLibrary } from "../core/scan";
import { inFocusedLibrary } from "../core/window-library";
import { menuAccelerator } from "../lib/menu-accelerator";
import { libraryRoot } from "../paths";
import { openRemoteLibraryWindow } from "../remote-library/window";
import {
  menuActionSourceFromClick,
  shouldOpenLibraryForMenuAction,
} from "./menu-action";
import { selectAllInTextField } from "./select-all";
import type { AppMenuContext } from "./types";

export interface AppMenuRuntimeDeps {
  /** The Library window a command is for, brought forward: the one focused last. */
  focusedOrMain: () => BrowserWindow | null;
  /** Asks for a Library and opens it in a window of its own. */
  openLibraryInNewWindow: () => void;
  /** Resolves after a recreated Library window finishes loading, so callers can send it IPC. */
  openLibraryWindow: () => Promise<void>;
  shortcuts: ShortcutPreferences;
}

function withFocusedWebContents(
  run: (contents: WebContents) => void,
): () => void {
  return () => {
    const win = BrowserWindow.getFocusedWindow();
    if (!win || win.isDestroyed()) return;
    run(win.webContents);
  };
}

export function createAppMenuContext(deps: AppMenuRuntimeDeps): AppMenuContext {
  const bindings = resolveShortcuts(deps.shortcuts);
  const accelerator = (id: ShortcutId) => menuAccelerator(bindings[id]);
  const navTo = (path: string) => async () => {
    await deps.openLibraryWindow();
    deps.focusedOrMain()?.webContents.send(IPC.nav, path);
  };
  const sendMenuAction: AppMenuContext["sendMenuAction"] =
    (id: MenuActionId) => async (_item, _window, event) => {
      if (routeCombineImagesZoom(id)) return;
      const source = menuActionSourceFromClick(event);
      if (!shouldOpenLibraryForMenuAction(source)) {
        const focused = BrowserWindow.getFocusedWindow();
        if (!focused || focused.isDestroyed()) return;
        const action: MenuActionEvent = { id, source };
        focused.webContents.send(IPC.menuAction, action);
        return;
      }
      await deps.openLibraryWindow();
      const action: MenuActionEvent = { id, source };
      deps.focusedOrMain()?.webContents.send(IPC.menuAction, action);
    };

  return {
    accelerator,
    appName: app.name,
    connectToServer: openRemoteLibraryWindow,
    developer: {
      toggleReactScan: withFocusedWebContents((contents) =>
        contents.send(IPC.devReactScan),
      ),
    },
    edit: {
      copy: withFocusedWebContents((contents) => contents.copy()),
      cut: withFocusedWebContents((contents) => contents.cut()),
      paste: withFocusedWebContents((contents) => contents.paste()),
      redo: withFocusedWebContents((contents) => {
        contents.redo();
        contents.send(IPC.editRedoRequested);
      }),
      selectAll: withFocusedWebContents((contents) => {
        void selectAllInTextField(contents);
      }),
      undo: withFocusedWebContents((contents) => {
        contents.undo();
        contents.send(IPC.editUndoRequested);
      }),
    },
    isMac: process.platform === "darwin",
    isPackaged: app.isPackaged,
    navTo,
    openExternalUrl: (url: string) => () => {
      void shell.openExternal(url);
    },
    openLibraryInNewWindow: deps.openLibraryInNewWindow,
    openLibraryWindow: () => void deps.openLibraryWindow(),
    openRecent: (id: string) => async () => {
      await deps.openLibraryWindow();
      deps.focusedOrMain()?.webContents.send(IPC.menuOpenSave, id);
    },
    rescanLibrary: () => {
      void inFocusedLibrary(() =>
        reconcileLibrary().catch((cause: unknown) => {
          /** Opening another Library stops this scan on purpose. */
          if (libraryStillOpen()) log.warn("[pond menu] rescan failed", cause);
        }),
      );
    },
    reloadLibrary: () => {
      deps.focusedOrMain()?.webContents.reload();
    },
    revealLibrary: () => {
      void inFocusedLibrary(async () => libraryRoot()).then((root) =>
        shell.openPath(root),
      );
    },
    sendMenuAction,
    showLogs: () => {
      void shell.openPath(app.getPath("logs"));
    },
    verifyLibrary: () => {
      void verifyLibrary();
    },
  };
}

async function verifyLibrary() {
  try {
    const { verifyLibraryIntegrity } = await import("../core/library-ops");
    await inFocusedLibrary(verifyLibraryIntegrity);
  } catch (error) {
    log.warn("[pond menu] verify failed", error);
  }
}
