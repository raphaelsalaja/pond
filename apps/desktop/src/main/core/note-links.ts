import { saves } from "@pond/schema/db";
import { linkedSaveIds } from "@shared/library-links";
import { and, desc, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "../db";

/** Most Notes a Save's Details lists as mentioning it. */
const MENTION_LIMIT = 200;

function likePattern(text: string): string {
  return `%${text.replaceAll(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/**
 * The Saves whose Note links to `id` with `pond://item/<id>`, newest first.
 * A Note's body is mirrored into its description, so that's what is searched;
 * each hit is parsed again so a longer id that starts with this one never counts.
 */
export function notesMentioning(db: Db, id: string): Array<string> {
  const link = `pond://item/${encodeURIComponent(id)}`;
  const rows = db
    .select({ id: saves.id, description: saves.description })
    .from(saves)
    .where(
      and(
        isNull(saves.deletedAt),
        ne(saves.id, id),
        sql`${saves.description} LIKE ${likePattern(link)} ESCAPE '\\'`,
      ),
    )
    .orderBy(desc(saves.savedAt), desc(saves.id))
    .all();
  return rows
    .filter((row) => linkedSaveIds(row.description ?? "").has(id))
    .slice(0, MENTION_LIMIT)
    .map((row) => row.id);
}
