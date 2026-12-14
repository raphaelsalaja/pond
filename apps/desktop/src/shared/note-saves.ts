import { isLockedNote } from "./locked-note";
import { isMarkdownPath } from "./note-document";
import { isAuxiliaryKind } from "./save-file-names";

/** Posts keep text too, but they are never Notes. */
export const NOTE_EXCLUDED_SOURCES = ["twitter", "threads"] as const;

interface NoteSaveFields {
  source: string;
  mediaType?: string | null;
  files?: ReadonlyArray<{ kind: string; path: string }> | null;
}

/**
 * A Save the Notes destination lists: a text Save whose content is a
 * Markdown file (`note.md` or an imported `.md` / `.markdown`), a locked
 * Note's sealed file, or a New Note that has no file yet. Mirrors `noteSaveWhere` in the main process.
 */
export function isNoteSaveRow(save: NoteSaveFields): boolean {
  if (save.mediaType?.toLowerCase() !== "text") return false;
  if (NOTE_EXCLUDED_SOURCES.some((source) => source === save.source)) {
    return false;
  }
  if (isLockedNote(save)) return true;
  const files = (save.files ?? []).filter(
    (file) => !isAuxiliaryKind(file.kind),
  );
  if (files.some((file) => isMarkdownPath(file.path))) return true;
  return save.source === "local" && files.length === 0;
}
