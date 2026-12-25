import { setImmediate as nextTurn } from "node:timers/promises";
import { saves } from "@pond/schema/db";
import { inArray } from "drizzle-orm";
import { summarizeSaves } from "../../shared/selection-summary";
import type {
  SelectionSummary,
  SummarizedSave,
} from "../../shared/selection-summary";
import type { Db } from "../db";

/** Saves read per step. Other work gets a turn in between, so a whole Library doesn't hold up the app. */
const READ_SIZE = 2000;

const COLUMNS = {
  id: saves.id,
  notes: saves.notes,
  rating: saves.rating,
  favorite: saves.favorite,
  tags: saves.tags,
  fileSize: saves.fileSize,
  mediaType: saves.mediaType,
};

function readSaves(db: Db, ids: Array<string>): Array<SummarizedSave> {
  const rows = new Map(
    db
      .select(COLUMNS)
      .from(saves)
      .where(inArray(saves.id, ids))
      .all()
      .map((row) => [row.id, row]),
  );
  const unsized = [...rows.values()].flatMap((row) =>
    row.fileSize === null ? [row.id] : [],
  );
  const sizes = new Map(
    unsized.length === 0
      ? []
      : db
          .select({
            id: saves.id,
            files: saves.files,
            description: saves.description,
          })
          .from(saves)
          .where(inArray(saves.id, unsized))
          .all()
          .map((row) => [row.id, row]),
  );
  return ids.flatMap((id) => {
    const row = rows.get(id);
    if (!row) return [];
    const size = sizes.get(id);
    return [
      {
        ...row,
        files: size?.files ?? [],
        description: size?.description ?? null,
      },
    ];
  });
}

/** Adds up a selection for Details, which would otherwise load every selected Save in full. */
export async function querySelectionSummary(
  db: Db,
  ids: ReadonlyArray<string>,
): Promise<SelectionSummary> {
  const selected: Array<SummarizedSave> = [];
  for (let at = 0; at < ids.length; at += READ_SIZE) {
    if (at > 0) await nextTurn();
    for (const save of readSaves(db, ids.slice(at, at + READ_SIZE))) {
      selected.push(save);
    }
  }
  return summarizeSaves(selected);
}
