/** All Libraries share one renderer origin, so Library-scoped localStorage keys must include the active Library id. */

function activeLibraryId(): string {
  try {
    return window.pond.libraryId();
  } catch {
    return "unbound";
  }
}

/** The key this window's `pond://` file addresses carry, when it shows a Library open beside the first one. */
export function mediaLibraryKey(): string | null {
  try {
    return window.pond.mediaLibrary();
  } catch {
    return null;
  }
}

export function libraryScopedKey(base: string): string {
  return `${base}:${activeLibraryId()}`;
}
