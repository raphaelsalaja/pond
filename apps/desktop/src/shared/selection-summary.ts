import { isAuxiliaryKind } from "./save-file-names";

/** The parts of a Save that Details adds up for a selection. */
export interface SummarizedSave {
  notes?: string | null;
  rating?: number | null;
  favorite?: boolean | null;
  tags: ReadonlyArray<string>;
  fileSize?: number | null;
  mediaType?: string | null;
  description?: string | null;
  files: ReadonlyArray<{ kind: string; size: number }>;
}

export interface SelectionSummary {
  /** Saves found, which is fewer than asked for when some are gone. */
  count: number;
  /** `null` when the Saves differ, and empty when none has a note. */
  notes: string | null;
  /** `null` when the Saves differ, and 0 when none is rated. */
  rating: number | null;
  /** Whether every Save is a favorite. */
  favorite: boolean;
  size: number;
  tags: Array<{ name: string; count: number }>;
}

/** Pond's own covers and sidecars aren't the Save's size; a Note without a file counts its text. */
export function totalSize(
  save: Pick<
    SummarizedSave,
    "fileSize" | "mediaType" | "description" | "files"
  >,
): number {
  if (save.fileSize !== null && save.fileSize !== undefined) {
    return save.fileSize;
  }
  const originals = save.files.filter((file) => !isAuxiliaryKind(file.kind));
  if (originals.length === 0 && save.mediaType?.toLowerCase() === "text") {
    return new TextEncoder().encode(save.description?.trim() ?? "").byteLength;
  }
  return originals.reduce((sum, file) => sum + file.size, 0);
}

/** Saves are read in selection order, so a tag keeps the spelling of the first Save that has it. */
export function summarizeSaves(
  saves: Iterable<SummarizedSave>,
): SelectionSummary {
  let first: SummarizedSave | undefined;
  let count = 0;
  let sameNotes = true;
  let sameRating = true;
  let favorite = true;
  let size = 0;
  const tags = new Map<string, { name: string; count: number }>();
  for (const save of saves) {
    first ??= save;
    count += 1;
    sameNotes &&= save.notes === first.notes;
    sameRating &&= save.rating === first.rating;
    favorite &&= save.favorite === true;
    size += totalSize(save);
    for (const name of new Set(save.tags)) {
      const key = name.toLowerCase();
      const tag = tags.get(key);
      if (tag) tag.count += 1;
      else tags.set(key, { name, count: 1 });
    }
  }
  return {
    count,
    notes: sameNotes ? (first?.notes ?? "") : null,
    rating: sameRating ? (first?.rating ?? 0) : null,
    favorite: count > 0 && favorite,
    size,
    tags: [...tags.values()],
  };
}
