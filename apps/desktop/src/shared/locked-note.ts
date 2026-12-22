import { DERIVED_TEXT_FIELDS, isAgentStamp } from "./derived-text";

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

/** Save fields that hold a Note's words or something made from them. A locked Note keeps them empty. */
interface NoteTextFields {
  description?: string | null;
  embedding?: ReadonlyArray<number> | null;
  embeddingInput?: string | null;
  suggestedTags?: ReadonlyArray<string> | null;
  caption?: string | null;
  captionModel?: string | null;
  ocrText?: string | null;
  ocrModel?: string | null;
  transcript?: string | null;
  transcriptModel?: string | null;
}

/**
 * The patch without any text a locked Note must not hold. Clearing a field
 * stays allowed. A writer that read the Note before it was locked, such as a
 * tag suggester or an embedder, can't put its words back this way.
 */
export function withoutNoteText<T extends NoteTextFields>(patch: T): T {
  const next = { ...patch };
  if (next.description) delete next.description;
  if (next.embedding) delete next.embedding;
  if (next.embeddingInput) delete next.embeddingInput;
  if (next.suggestedTags) delete next.suggestedTags;
  for (const [text, model] of DERIVED_TEXT_FIELDS) {
    if (!next[text]) continue;
    delete next[text];
    /** An agent's stamp without its text would keep local models off the field after the lock is removed. */
    if (isAgentStamp(next[model])) delete next[model];
  }
  return next;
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
