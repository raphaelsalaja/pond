import { dialog } from "electron";
import log from "electron-log/main.js";
import { messages } from "../shared/i18n";
import { appPath } from "./app-paths";
import { closeCombineImagesWindowOf } from "./core/combine-images-window";
import { downloadLibraryIndexFiles } from "./core/library-cloud-files";
import { createLibraryWindows } from "./core/library-windows";
import type { LibraryWindowResult } from "./core/library-windows";
import { closePreviewWindowsOf } from "./core/preview-windows";
import { reconcileLibrary } from "./core/scan";
import { outsideLibrary } from "./database/guest";
import { besideLibrary } from "./db";
import { serializeLocationChange } from "./ipc/queries/location-change-queue";
import { libraryNameFromPath } from "./lib/library-id";
import { libraryRoot } from "./paths";
import { createSecondWindow, isAppQuitting, openLibraryWindow } from "./window";
import { secondWindows } from "./window-state";

const t = messages("dialogs");

/** Tells the person why a window went away: nothing in a Library whose folder is gone can be read or saved. */
function closeWindowOfMissingLibrary(libraryId: string): void {
  const root = besideLibrary(libraryId)?.paths.libraryRoot;
  if (!root || !libraryWindows.closeIfFolderGone(libraryId)) return;
  void dialog.showMessageBox({
    type: "warning",
    message: t("libraryWindowClosedMessage", {
      name: libraryNameFromPath(root),
    }),
    detail: t("libraryWindowClosedDetail", { path: root }),
  });
}

export const libraryWindows = createLibraryWindows({
  appData: () => appPath("userData"),
  shownRoot: () => outsideLibrary(libraryRoot),
  windows: secondWindows,
  openWindow: (libraryId, place) =>
    createSecondWindow(libraryId, {
      onClosed: (shown) => void place.onClosed(shown),
      onFocused: closeWindowOfMissingLibrary,
      bounds: place.bounds,
      onMoved: place.onMoved,
    }),
  showFirstWindow: () => void openLibraryWindow(),
  download: async (root) => {
    await downloadLibraryIndexFiles({
      root,
      platform: process.platform,
      signal: new AbortController().signal,
      onProgress: () => {},
    });
  },
  scan: async () => {
    await reconcileLibrary();
  },
  closePreviews: (libraryId) => {
    closePreviewWindowsOf(libraryId);
    closeCombineImagesWindowOf(libraryId);
  },
  stopMessages: async (libraryId) => {
    const { stopLibraryMessages } = await import("./core/agent/chat");
    await stopLibraryMessages(libraryId);
  },
  quitting: isAppQuitting,
  warn: (message, cause) => log.warn(message, cause),
});

/** Opens a Library in a window of its own, or brings forward the window that shows it. */
export function openLibraryInNewWindow(
  path: string,
): Promise<LibraryWindowResult> {
  return serializeLocationChange(() => libraryWindows.open(path));
}

/** Opens again the windows that were open when Pond last quit, after the first one is up. */
export function restoreLibraryWindows(): Promise<void> {
  return serializeLocationChange(() => libraryWindows.restore());
}

/** Asks for a Library, then opens it in a window of its own. The File menu's way in. */
export async function pickLibraryForNewWindow(): Promise<void> {
  const picked = await dialog.showOpenDialog({
    title: t("openExistingPondTitle"),
    buttonLabel: t("openButtonLabel"),
    properties: ["openFile", "openDirectory"],
  });
  const path = picked.filePaths[0];
  if (picked.canceled || !path) return;
  const result = await openLibraryInNewWindow(path);
  if (result.ok) return;
  void dialog.showMessageBox({
    type: "warning",
    message: t("unusableLibraryMessage"),
    detail: result.error,
  });
}
