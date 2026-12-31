/** The windows that show a Library open beside the first one, by the id of their page. */
const besideWindows = new Map<number, string>();

/** The key each Library shown beside the first one has in its windows' `pond://` file addresses. */
const mediaKeys = new Map<string, string>();

/** Makes a window's calls run in a Library open beside the one the first window shows. */
export function showLibraryInWindow(senderId: number, libraryId: string): void {
  besideWindows.set(senderId, libraryId);
  /** A host is read without regard to case, so the key is short, lower case and this process's own. */
  if (!mediaKeys.has(libraryId)) {
    mediaKeys.set(libraryId, `b${mediaKeys.size + 1}`);
  }
}

/** The key a Library shown beside the first one has in `pond://` file addresses. */
export function mediaKeyOfLibrary(libraryId: string): string | null {
  return mediaKeys.get(libraryId) ?? null;
}

/** The Library a key in a `pond://` file address stands for. */
export function libraryOfMediaKey(key: string): string | null {
  for (const [libraryId, known] of mediaKeys) {
    if (known === key) return libraryId;
  }
  return null;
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
