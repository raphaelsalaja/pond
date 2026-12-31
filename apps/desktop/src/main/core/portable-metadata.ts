import { existsSync } from "node:fs";
import { join } from "node:path";
import { restoreOrganizationBundle } from "./organization-bundle";
import { writeTagsBundle } from "./tags-bundle";
/**
 * Writes the open Library's metadata into its folder before it is copied, moved or renamed.
 * Those changes run outside any Library, since they close one and open another, so this
 * enters the Library the window shows for as long as it reads.
 */
export async function flushPortableMetadata(): Promise<void> {
  const { inShownLibrary } = await import("./open-library");
  await inShownLibrary(flushShownLibrary);
}

async function flushShownLibrary(): Promise<void> {
  const { getDb } = await import("../db");
  const { libraryRoot, saveFile } = await import("../paths");
  const { libraryStillOpen } = await import("./open-library");
  const { saves, tagGroups, tags } = await import("@pond/schema/db");
  const { and, asc, gt, isNull } = await import("drizzle-orm");
  const { readFile } = await import("node:fs/promises");
  const { StoredInfoDocSchema } = await import("../lib/library-format");
  const { writeSaveInfo } = await import("../lib/library");
  const db = await getDb();
  const root = libraryRoot();
  restoreOrganizationBundle(db, root);
  /** Tag commits write `tags.json` synchronously; only seed when missing so backup never clobbers an unapplied synced file. */
  if (
    !existsSync(join(root, "tags.json")) &&
    (db.select({ id: tags.id }).from(tags).limit(1).all().length > 0 ||
      db.select({ id: tagGroups.id }).from(tagGroups).limit(1).all().length > 0)
  ) {
    writeTagsBundle(db, root);
  }
  let cursor = "";
  while (true) {
    if (!libraryStillOpen() || libraryRoot() !== root) {
      throw new Error("The library changed while preparing its metadata.");
    }
    const rows = await db
      .select()
      .from(saves)
      .where(and(gt(saves.id, cursor), isNull(saves.deletedAt)))
      .orderBy(asc(saves.id))
      .limit(250);
    if (!rows.length) return;
    for (const row of rows) {
      const path = saveFile(row.id, "info.json");
      if (!existsSync(path)) continue;
      const info = StoredInfoDocSchema.parse(
        JSON.parse(await readFile(path, "utf8")),
      );
      if (!info.userData) await writeSaveInfo(row);
    }
    cursor = rows.at(-1)?.id ?? cursor;
  }
}
