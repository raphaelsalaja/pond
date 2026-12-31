import {
  readLibraryStored,
  writeLibraryStored,
} from "@/shared/lib/library-scope";

const LOCKED_KEY = "pond.note.locked";

/** The Notes with Lock Editing on. It is remembered on this device only. */
export function lockedNotes(): Set<string> {
  try {
    const value: unknown = JSON.parse(readLibraryStored(LOCKED_KEY) ?? "[]");
    return new Set(
      Array.isArray(value)
        ? value.filter((id): id is string => typeof id === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

export function setNoteLocked(id: string, locked: boolean): void {
  const ids = lockedNotes();
  if (locked) ids.add(id);
  else ids.delete(id);
  writeLibraryStored(LOCKED_KEY, JSON.stringify([...ids]));
}
