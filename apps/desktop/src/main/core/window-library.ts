import { besideLibrary } from "../db";
import {
  besideLibraryOfWindow,
  focusedBesideLibrary,
  windowLibraryClosed,
} from "../lib/window-libraries";
import { inLibraryBeside, inShownLibrary } from "./open-library";

/**
 * Runs a window's call in the Library that window shows. A window that shows a Library open
 * beside the first one never falls back to the first: once its Library or the window
 * itself has closed, its calls fail. The Library is settled before anything is awaited, so
 * a call keeps the one its window showed when it was made.
 */
export function inSenderLibrary<T>(
  senderId: number,
  run: () => Promise<T>,
): Promise<T> {
  if (windowLibraryClosed(senderId)) {
    return Promise.reject(new Error("That window has closed."));
  }
  const libraryId = besideLibraryOfWindow(senderId);
  return libraryId === undefined
    ? inShownLibrary(run)
    : inLibraryBeside(libraryId, run);
}

/**
 * The Library what belongs to the whole app acts on: the menu bar icon, the app menu, Quick
 * Capture and the File To ring. It is the one whose window was focused last. Null stands
 * for the first window's Library, which they fall back to once the other has closed.
 */
export function focusedLibrary(): string | null {
  const libraryId = focusedBesideLibrary();
  return libraryId !== null && besideLibrary(libraryId) ? libraryId : null;
}

/** Runs `run` in the Library `focusedLibrary` answered with, so an overlay stays in the Library it opened for. */
export function inLibraryOf<T>(
  libraryId: string | null,
  run: () => Promise<T>,
): Promise<T> {
  return libraryId === null
    ? inShownLibrary(run)
    : inLibraryBeside(libraryId, run);
}

/** Runs `run` in the Library whose window was focused last. */
export function inFocusedLibrary<T>(run: () => Promise<T>): Promise<T> {
  return inLibraryOf(focusedLibrary(), run);
}
