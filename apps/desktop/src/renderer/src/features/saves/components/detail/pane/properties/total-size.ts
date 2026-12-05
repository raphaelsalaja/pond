import { isAuxiliaryKind } from "@shared/save-file-names";
import type { Save } from "@/features/saves/types";

/** Pond's own covers and sidecars aren't the Save's size; a Note without a file counts its text. */
export function totalSize(save: Save): number {
  if (save.fileSize !== null && save.fileSize !== undefined) {
    return save.fileSize;
  }
  const originals = save.files.filter((file) => !isAuxiliaryKind(file.kind));
  if (originals.length === 0 && save.mediaType?.toLowerCase() === "text") {
    return new TextEncoder().encode(save.description?.trim() ?? "").byteLength;
  }
  return originals.reduce((sum, file) => sum + file.size, 0);
}
