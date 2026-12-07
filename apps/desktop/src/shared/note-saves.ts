import type { NOTES_VIEW_SCOPES } from "@pond/schema/db";
import { isMarkdownPath } from "./note-document";
import { ARTICLE_KIND, isAuxiliaryKind } from "./save-file-names";

/** Posts keep text too, but they are never Notes. */
export const NOTE_EXCLUDED_SOURCES = ["twitter", "threads"] as const;

/** What the Notes destination lists: only Notes, or every Save that reads as text. */
export type NotesScope = (typeof NOTES_VIEW_SCOPES)[number];

interface NoteSaveFields {
  source: string;
  mediaType?: string | null;
  files?: ReadonlyArray<{ kind: string; path: string }> | null;
}

/**
 * A Save the Notes destination lists: a text Save whose content is a
 * Markdown file (`note.md` or an imported `.md` / `.markdown`), or a New Note
 * that has no file yet. Mirrors `noteSaveWhere` in the main process.
 */
export function isNoteSaveRow(save: NoteSaveFields): boolean {
  if (save.mediaType?.toLowerCase() !== "text") return false;
  if (NOTE_EXCLUDED_SOURCES.some((source) => source === save.source)) {
    return false;
  }
  const files = (save.files ?? []).filter(
    (file) => !isAuxiliaryKind(file.kind),
  );
  if (files.some((file) => isMarkdownPath(file.path))) return true;
  return save.source === "local" && files.length === 0;
}

/**
 * A Save the Notes destination lists under All Text Saves: a Note, or a Save
 * that reads as text, either a text Save or a page Pond kept a reader copy of.
 * Posts stay out, as they do for Notes. Mirrors `textSaveWhere` in the main
 * process.
 */
export function isTextSaveRow(save: NoteSaveFields): boolean {
  if (isNoteSaveRow(save)) return true;
  if (NOTE_EXCLUDED_SOURCES.some((source) => source === save.source)) {
    return false;
  }
  if (save.mediaType?.toLowerCase() === "text") return true;
  return (save.files ?? []).some((file) => file.kind === ARTICLE_KIND);
}

/** The row test for a Notes scope. */
export function isNotesScopeRow(
  save: NoteSaveFields,
  scope: NotesScope,
): boolean {
  return scope === "text" ? isTextSaveRow(save) : isNoteSaveRow(save);
}
