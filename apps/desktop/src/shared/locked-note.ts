/** The Asset a locked Note keeps its encrypted text in, in place of `note.md`. */
export const LOCKED_NOTE_FILE = "note.locked.json";
export const LOCKED_NOTE_KIND = "locked_note";
export const LOCKED_NOTE_MIME_TYPE = "application/json";

interface SaveFiles {
  files?: ReadonlyArray<{ kind: string }> | null;
}

/** A Note whose text is encrypted at rest. Its title, tags, folder and dates stay readable. */
export function isLockedNote(save: SaveFiles): boolean {
  return (save.files ?? []).some((file) => file.kind === LOCKED_NOTE_KIND);
}

/** The locked file's place in the Save's files, or -1 for a Note that isn't locked. */
export function lockedNoteFileIndex(save: SaveFiles): number {
  return (save.files ?? []).findIndex((file) => file.kind === LOCKED_NOTE_KIND);
}

/** The Note-lock session the renderer shows: whether the Library has a Lock Password, and whether its locked Notes are open. */
export interface NoteLockStatus {
  hasPassword: boolean;
  unlocked: boolean;
}

/**
 * Touch ID for this Library's locked Notes, on this Mac: unavailable on other
 * platforms and Macs without it, so they show no Touch ID controls.
 */
export type NoteLockTouchId = "unavailable" | "off" | "on";

/** A Touch ID answer. `cancelled` means the person closed the sheet, which needs no message. */
export type TouchIdResult =
  | { ok: true }
  | { ok: false; error: string; cancelled?: true };

/** Shortest Lock Password Pond accepts when one is created. */
export const MIN_LOCK_PASSWORD_LENGTH = 8;
