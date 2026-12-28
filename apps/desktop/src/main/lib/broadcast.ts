import { guestLibrary } from "../database/guest";
import { electronApi } from "../electron-api";
import { isPondPageUrl } from "./trusted-url";

/** The part of a window `broadcast` uses; tests pass their own. */
interface PageWindow<T> {
  isDestroyed: () => boolean;
  webContents: {
    getURL: () => string;
    send: (channel: string, payload: T) => void;
  };
}

/**
 * Each send clones the payload, so hidden harvest, render and extract windows, which never listen, are skipped.
 * Windows show the open Library, so nothing is sent about a Library this process only visits.
 */
export function broadcast<T>(
  channel: string,
  payload: T,
  windows: ReadonlyArray<
    PageWindow<T>
  > = electronApi.BrowserWindow?.getAllWindows() ?? [],
): void {
  if (guestLibrary.getStore()) return;
  for (const win of windows) {
    if (win.isDestroyed()) continue;
    if (!isPondPageUrl(win.webContents.getURL())) continue;
    win.webContents.send(channel, payload);
  }
}
