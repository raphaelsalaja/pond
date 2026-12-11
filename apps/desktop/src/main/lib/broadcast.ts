import { electronApi } from "../electron-api";
import { isPondPageUrl } from "./trusted-url";

/** Each send clones the payload, so hidden harvest, render and extract windows, which never listen, are skipped. */
export function broadcast<T>(channel: string, payload: T): void {
  for (const win of electronApi.BrowserWindow?.getAllWindows() ?? []) {
    if (win.isDestroyed()) continue;
    if (!isPondPageUrl(win.webContents.getURL())) continue;
    win.webContents.send(channel, payload);
  }
}
