/** The windows that show a Library open beside the first one, by the id of their page. */
const besideWindows = new Map<number, string>();

/** Makes a window's calls run in a Library open beside the one the first window shows. */
export function showLibraryInWindow(senderId: number, libraryId: string): void {
  besideWindows.set(senderId, libraryId);
}

/** A window opened from another, such as a preview, shows the Library the first one does. */
export function followWindowLibrary(senderId: number, openerId: number): void {
  const libraryId = besideWindows.get(openerId);
  if (libraryId !== undefined) besideWindows.set(senderId, libraryId);
}

/** Forgets a window that closed. */
export function forgetWindowLibrary(senderId: number): void {
  besideWindows.delete(senderId);
}

/** The Library open beside the first one that this window shows, if it shows one. */
export function besideLibraryOfWindow(senderId: number): string | undefined {
  return besideWindows.get(senderId);
}

/** Each Library open beside the first one that some window shows. */
export function librariesShownBeside(): Array<string> {
  return [...new Set(besideWindows.values())];
}
