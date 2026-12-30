import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { WatchedFolder } from "@pond/schema/db";
import log from "electron-log/main.js";
import { z } from "zod";
import { resolvePaths } from "../paths";
import { knownLibraries } from "./known-libraries";
import { claimWatchedFolders, readAllWatchedFolders } from "./prefs";
import { entryFolderId, pathOverlap } from "./watched-folders";

/** What a Library's own files say it has imported from watched folders. */
export interface ImportRecord {
  /** The folders its import log names. */
  folderIds: ReadonlySet<string>;
  /** The files it has imported, by where they were on disk. */
  files: ReadonlyArray<string>;
}

const LogSchema = z.object({
  entries: z.array(z.object({ folderId: z.string().optional() })),
});
const CheckpointsSchema = z.record(z.string(), z.string());

/** Parses one of a Library's files. One that is missing or can't be read gives null. */
async function readRecord<T>(
  path: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  try {
    const parsed = schema.safeParse(JSON.parse(await readFile(path, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Reads what the Library at `root` has imported. A Library that can't be read has imported nothing. */
async function readImportRecord(root: string): Promise<ImportRecord> {
  const logged = await readRecord(
    join(root, "auto-import-log.json"),
    LogSchema,
  );
  const checkpoints = await readRecord(
    join(root, "auto-import-checkpoints.json"),
    CheckpointsSchema,
  );
  return {
    folderIds: new Set(logged?.entries.map(entryFolderId)),
    files: Object.keys(checkpoints ?? {}),
  };
}

function importedFrom(record: ImportRecord, folder: WatchedFolder): boolean {
  if (record.folderIds.has(folder.id)) return true;
  if (folder.remote) return false;
  return record.files.some(
    (file) => pathOverlap(file, folder.path) === "inside",
  );
}

/**
 * Which folders without an owner the open Library takes. It takes a folder it has
 * imported from. A folder only another Library has imported from waits for that Library,
 * so its files are never imported a second time here. A folder nothing has imported from
 * can't be told apart, and stays with the Library that is open.
 */
export function foldersToClaim(
  folders: ReadonlyArray<WatchedFolder>,
  here: ImportRecord,
  elsewhere: ReadonlyArray<ImportRecord>,
): Set<string> {
  const claimed = new Set<string>();
  for (const folder of folders) {
    if (folder.libraryId) continue;
    if (
      importedFrom(here, folder) ||
      !elsewhere.some((record) => importedFrom(record, folder))
    ) {
      claimed.add(folder.id);
    }
  }
  return claimed;
}

/**
 * Gives folders saved before folders had an owner to the open Library, where they are
 * its own. Runs before watching starts, so a folder that belongs elsewhere is never read here.
 */
export async function adoptWatchedFolders(): Promise<void> {
  const unowned = (await readAllWatchedFolders()).filter(
    (folder) => !folder.libraryId,
  );
  if (unowned.length === 0) return;
  const paths = resolvePaths();
  const others: Array<ImportRecord> = [];
  try {
    for (const library of await knownLibraries(paths)) {
      if (library.open || !library.available) continue;
      others.push(await readImportRecord(library.path));
    }
  } catch (error) {
    log.warn("[pond auto-import] other Libraries not read", error);
  }
  const here = await readImportRecord(paths.libraryRoot);
  await claimWatchedFolders(foldersToClaim(unowned, here, others));
}
