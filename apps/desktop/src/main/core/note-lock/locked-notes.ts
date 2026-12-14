import { saves } from "@pond/schema/db";
import { eq } from "drizzle-orm";
import { isLockedNote } from "../../../shared/locked-note";
import { getDb } from "../../db";

/** Whether the Save with this id is a locked Note. */
export async function isLockedNoteId(id: string): Promise<boolean> {
  const db = await getDb();
  const row = db
    .select({ files: saves.files })
    .from(saves)
    .where(eq(saves.id, id))
    .get();
  return row ? isLockedNote(row) : false;
}
