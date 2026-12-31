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

/**
 * Reads a value this window keeps for its own Library. A value stored before it was kept
 * per Library is still read from its old place, until this Library writes its own.
 */
export function readLibraryStored(base: string): string | null {
  return (
    localStorage.getItem(libraryScopedKey(base)) ?? localStorage.getItem(base)
  );
}

/** Stores a value for this window's Library, where no other Library's window reads it. */
export function writeLibraryStored(base: string, value: string): void {
  localStorage.setItem(libraryScopedKey(base), value);
}
