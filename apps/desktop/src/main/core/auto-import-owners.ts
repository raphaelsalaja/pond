import { saves } from "@pond/schema/db";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "../db";
import { executeBatch } from "./executor";

interface LoggedFolder {
  id: string;
  history: ReadonlyArray<{ ok: boolean; id?: string }>;
}

/**
 * Gives Saves a folder imported before imports carried their folder's id that
 * folder as owner, so its Overview and Rules count them. Only the logged
 * imports can be matched, and a Save that already has an owner keeps it.
 */
export async function claimLoggedImports(
  folders: ReadonlyArray<LoggedFolder>,
): Promise<number> {
  const owners = new Map<string, string>();
  for (const folder of folders) {
    for (const entry of folder.history) {
      if (entry.ok && entry.id) owners.set(entry.id, folder.id);
    }
  }
  if (owners.size === 0) return 0;
  const db = await getDb();
  const rows = db
    .select({ id: saves.id })
    .from(saves)
    .where(
      and(
        inArray(saves.id, [...owners.keys()]),
        isNull(saves.accountId),
        eq(saves.importedFrom, "watched-folder"),
      ),
    )
    .all();
  if (rows.length === 0) return 0;
  await executeBatch(
    rows.map((row) => ({
      kind: "update" as const,
      model: "save" as const,
      id: row.id,
      patch: { accountId: owners.get(row.id) ?? null },
      before: { accountId: null },
      meta: { actor: "system" as const, actorReason: "auto-import:owner" },
    })),
  );
  return rows.length;
}
