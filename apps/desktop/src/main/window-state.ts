import type { BrowserWindow } from "electron";

interface MainWindowState {
  current: BrowserWindow | null;
}

export const mainWindowState: MainWindowState = { current: null };

/** The windows that show a Library open beside the first window's, by that Library's id. */
export const secondWindows = new Map<string, BrowserWindow>();
