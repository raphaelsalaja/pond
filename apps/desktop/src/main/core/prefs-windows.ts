import type { Prefs } from "@pond/schema/db";
import log from "electron-log/main.js";
import { IPC } from "../../shared/constants";
import { broadcast } from "../lib/broadcast";
import { librariesShownBeside } from "../lib/window-libraries";
import { inLibraryBeside } from "./open-library";
import { getPrefs } from "./prefs";

/**
 * Tells the windows of a change to the settings of the Library the first window shows.
 * Settings that belong to the app are part of every Library's, so a window that shows a
 * Library open beside is sent its own Library's settings, read again.
 */
export function tellWindowsOfPrefs(prefs: Prefs): void {
  broadcast(IPC.prefsChanged, prefs);
  for (const libraryId of librariesShownBeside()) void tellBeside(libraryId);
}

async function tellBeside(libraryId: string): Promise<void> {
  try {
    await inLibraryBeside(libraryId, async () =>
      broadcast(IPC.prefsChanged, await getPrefs()),
    );
  } catch (error) {
    log.warn("[pond prefs] telling a second window failed", error);
  }
}
