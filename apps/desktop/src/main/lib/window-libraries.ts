/** The windows that show a Library open beside the first one, by the id of their page. */
const besideWindows = new Map<number, string>();

/**
 * The closed windows that showed a Library open beside the first one. A page's id is never
 * given to another page, so a late call from one of them is told apart for good.
 */
const closedWindows = new Set<number>();

/** The key each Library shown beside the first one has in its windows' `pond://` file addresses. */
const mediaKeys = new Map<string, string>();

/** Makes a window's calls run in a Library open beside the one the first window shows. */
export function showLibraryInWindow(senderId: number, libraryId: string): void {
  besideWindows.set(senderId, libraryId);
  closedWindows.delete(senderId);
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
  if (libraryId === undefined) return;
  besideWindows.set(senderId, libraryId);
  closedWindows.delete(senderId);
}

/** Forgets a window that closed. A call that still arrives from it fails. */
export function forgetWindowLibrary(senderId: number): void {
  if (besideWindows.delete(senderId)) closedWindows.add(senderId);
}

/** Whether this window showed a Library open beside the first one and has closed. */
export function windowLibraryClosed(senderId: number): boolean {
  return closedWindows.has(senderId);
}

/** The Library of the Library window focused last, when that is one open beside the first. */
let focusedBeside: string | null = null;

/** Notes that a Library window took focus: the first one, or one that shows a Library open beside it. */
export function noteLibraryWindowFocused(senderId: number): void {
  focusedBeside = besideWindows.get(senderId) ?? null;
}

/**
 * The Library open beside the first one whose window was focused last, or null when the
 * first window was, or when that Library has no window left.
 */
export function focusedBesideLibrary(): string | null {
  if (focusedBeside === null) return null;
  for (const libraryId of besideWindows.values()) {
    if (libraryId === focusedBeside) return focusedBeside;
  }
  return null;
}

/** The Library open beside the first one that this window shows, if it shows one. */
export function besideLibraryOfWindow(senderId: number): string | undefined {
  return besideWindows.get(senderId);
}

/** Each Library open beside the first one that some window shows. */
export function librariesShownBeside(): Array<string> {
  return [...new Set(besideWindows.values())];
}
