import { visitedLibrary } from "../database/guest";
import { electronApi } from "../electron-api";
import { isPondPageUrl } from "./trusted-url";
import { besideLibraryOfWindow } from "./window-libraries";

/** The part of a window `broadcast` uses; tests pass their own. */
interface PageWindow<T> {
  isDestroyed: () => boolean;
  webContents: {
    id: number;
    getURL: () => string;
    send: (channel: string, payload: T) => void;
  };
}

/**
 * Tells the windows of the Library the running code is in. Code in the Library the first
 * window shows, or in none, reaches the windows that show that Library. Code in a Library
 * open beside it reaches that Library's windows only, and code visiting a Library no
 * window shows reaches none.
 * Each send clones the payload, so hidden harvest, render and extract windows, which never listen, are skipped.
 */
export function broadcast<T>(
  channel: string,
  payload: T,
  windows: ReadonlyArray<PageWindow<T>> = allWindows(),
): void {
  const libraryId = visitedLibrary()?.library.id;
  for (const win of pondPages(windows)) {
    if (besideLibraryOfWindow(win.webContents.id) !== libraryId) continue;
    win.webContents.send(channel, payload);
  }
}

/** Tells every window, whichever Library it shows: for what belongs to the app and to no Library. */
export function broadcastEverywhere<T>(
  channel: string,
  payload: T,
  windows: ReadonlyArray<PageWindow<T>> = allWindows(),
): void {
  for (const win of pondPages(windows)) win.webContents.send(channel, payload);
}

function allWindows<T>(): ReadonlyArray<PageWindow<T>> {
  return electronApi.BrowserWindow?.getAllWindows() ?? [];
}

function pondPages<T>(
  windows: ReadonlyArray<PageWindow<T>>,
): Array<PageWindow<T>> {
  return windows.filter(
    (win) => !win.isDestroyed() && isPondPageUrl(win.webContents.getURL()),
  );
}
