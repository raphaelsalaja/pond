import { besideLibraryOfWindow } from "../lib/window-libraries";
import { inLibraryBeside, inShownLibrary } from "./open-library";

/**
 * Runs a window's call in the Library that window shows. A window that shows a Library open
 * beside the first one never falls back to the first: once its Library has closed, its
 * calls fail.
 */
export function inSenderLibrary<T>(
  senderId: number,
  run: () => Promise<T>,
): Promise<T> {
  const libraryId = besideLibraryOfWindow(senderId);
  return libraryId === undefined
    ? inShownLibrary(run)
    : inLibraryBeside(libraryId, run);
}
