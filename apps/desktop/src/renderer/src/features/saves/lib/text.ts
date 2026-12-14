import { classifyLibraryFile } from "@shared/file-format";
import { isLockedNote, lockedNoteFileIndex } from "@shared/locked-note";
import { isMarkdownPath } from "@shared/note-document";
import {
  isAuxiliaryKind,
  isOriginalImageKind,
  isPostRenderKind,
} from "@shared/save-file-names";
import {
  arenaBlockClassFromRawJson,
  textBodyFromFields,
} from "@shared/text-card";
import { composeContentDescription } from "@/features/saves/lib/content-description";
import { hasArchive, isArchiveFile } from "@/features/saves/lib/media/archive";
import type { Save, SaveFile } from "@/features/saves/types";

export function textBodyForSave(save: Save): string {
  const fromDescription = composeContentDescription(save).trim();
  if (fromDescription) return fromDescription;
  if (save.mediaType?.toLowerCase() === "text") {
    return textBodyFromFields(null, save.title) || "Untitled";
  }
  return "";
}

export function noteBodyForSave(save: Save): string {
  return save.description?.trim() ?? "";
}

export function displayTitleForSave(save: Save): string {
  const title = save.title?.trim();
  if (title) return title;
  if (save.mediaType?.toLowerCase() === "text") return "Untitled";
  return save.url;
}

export function arenaBlockClass(save: Save): string | null {
  return arenaBlockClassFromRawJson(save.rawJson);
}

function isMediaFile(file: SaveFile): boolean {
  if (isAuxiliaryKind(file.kind)) return false;
  if (file.kind === "video" || isOriginalImageKind(file.kind)) {
    return true;
  }
  if (file.mimeType?.startsWith("video/") === true) return true;
  if (file.mimeType?.startsWith("image/") === true) return true;
  const ext = file.path.split(".").pop()?.toLowerCase() ?? "";
  if (/^(png|jpe?g|gif|webp|avif|heic|heif|svg|bmp|tiff?|ico)$/.test(ext)) {
    return true;
  }
  return /^(mp4|webm|mov|m4v|mkv)$/i.test(ext);
}

export function isTextOnlyAsideFromCover(save: Save): boolean {
  return !(save.files ?? []).some(
    (f) => !isAuxiliaryKind(f.kind) && !isArchiveFile(f) && isMediaFile(f),
  );
}

export function isTextOnlySave(save: Save): boolean {
  if (save.source === "twitter" || save.source === "threads") return false;
  if ((save.files ?? []).some((f) => isPostRenderKind(f.kind))) return false;
  if (hasArchive(save)) return false;
  if (!isTextOnlyAsideFromCover(save)) return false;
  if (save.mediaType?.toLowerCase() === "text") return true;
  return Boolean(textBodyForSave(save));
}

/** The Markdown Asset a Note keeps its text in, or -1 for a Note that has none yet. */
export function noteFileIndex(save: Save): number {
  return (save.files ?? []).findIndex(
    (file) => !isAuxiliaryKind(file.kind) && isMarkdownPath(file.path),
  );
}

/** The file whose hash tells the editor its text changed: the Markdown Asset, or a locked Note's sealed file. */
export function noteRevisionIndex(save: Save): number {
  const locked = lockedNoteFileIndex(save);
  return locked >= 0 ? locked : noteFileIndex(save);
}

/**
 * A Save Pond shows and edits as a Markdown document: a Note, an imported
 * `.md` file, or a Save that is only text. Plain-text, code and data files
 * keep their own viewer.
 */
export function isNoteSave(save: Save): boolean {
  if (save.source === "twitter" || save.source === "threads") return false;
  if (hasArchive(save)) return false;
  const files = save.files ?? [];
  if (files.some((file) => isPostRenderKind(file.kind))) return false;
  if (
    save.mediaType?.toLowerCase() === "text" &&
    (noteFileIndex(save) >= 0 || isLockedNote(save))
  ) {
    return true;
  }
  const otherText = files.some(
    (file) =>
      !isAuxiliaryKind(file.kind) &&
      !isMarkdownPath(file.path) &&
      classifyLibraryFile(file.path, file.mimeType).mediaType === "text",
  );
  if (otherText) return false;
  /** A Note keeps the images and files pasted into it beside its text. */
  if (save.source === "local" && save.mediaType?.toLowerCase() === "text") {
    return true;
  }
  return isTextOnlySave(save);
}
