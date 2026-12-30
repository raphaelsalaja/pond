import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { WatchedFolder } from "@pond/schema/db";
import log from "electron-log/main.js";
import { z } from "zod";
import { resolvePaths } from "../paths";
import { LOG_LIMIT } from "./auto-import-runtime";
import { knownLibraries } from "./known-libraries";
import { claimWatchedFolders, readAllWatchedFolders } from "./prefs";
import { entryFolderId, pathOverlap } from "./watched-folders";

/** What a Library's own files say it has imported from watched folders. */
export interface ImportRecord {
  /** When the import log first names each folder. */
  firstLogged: ReadonlyMap<string, number>;
  /** Whether the log still holds every import, so those times are each folder's first. */
  complete: boolean;
  /** The files it has imported, by where they were on disk. Their order isn't kept. */
  files: ReadonlyArray<string>;
}

const LogSchema = z.object({
  entries: z.array(
    z.object({
      folderId: z.string().optional(),
      at: z.number().optional().catch(undefined),
    }),
  ),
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
  const entries = logged?.entries ?? [];
  const firstLogged = new Map<string, number>();
  for (const entry of entries) {
    if (entry.at === undefined) continue;
    const id = entryFolderId(entry);
    firstLogged.set(id, Math.min(entry.at, firstLogged.get(id) ?? entry.at));
  }
  return {
    firstLogged,
    complete: entries.length < LOG_LIMIT,
    files: Object.keys(checkpoints ?? {}),
  };
}

/** When a Library first imported from a folder, as far as its files can say. */
interface FirstImport {
  /** The earliest import still logged, or null when only the imported files are known. */
  at: number | null;
  /** False when the log has rolled over: the first import was then at or before `at`. */
  exact: boolean;
}

function firstImport(
  record: ImportRecord,
  folder: WatchedFolder,
): FirstImport | null {
  const at = record.firstLogged.get(folder.id);
  if (at !== undefined) return { at, exact: record.complete };
  if (folder.remote) return null;
  return record.files.some(
    (file) => pathOverlap(file, folder.path) === "inside",
  )
    ? { at: null, exact: false }
    : null;
}

/**
 * Which folders without an owner the open Library takes.
 *
 * A folder only one Library has imported from is that Library's. Every Library opened
 * used to import from every folder, so often several have: the folder then goes to the
 * one that imported from it first, which is where it was added. A folder another Library
 * came to first waits for that Library, so its files are never imported here again.
 *
 * The open Library takes the folder when the order can't be told (a log that has rolled
 * over, or no dates), and when no Library has imported from it at all.
 */
export function foldersToClaim(
  folders: ReadonlyArray<WatchedFolder>,
  here: ImportRecord,
  elsewhere: ReadonlyArray<ImportRecord>,
): Set<string> {
  const claimed = new Set<string>();
  for (const folder of folders) {
    if (folder.libraryId) continue;
    const mine = firstImport(here, folder);
    const theirs = elsewhere.flatMap(
      (record) => firstImport(record, folder) ?? [],
    );
    const anotherWasFirst = mine
      ? mine.exact &&
        mine.at !== null &&
        theirs.some((first) => first.at !== null && first.at < Number(mine.at))
      : theirs.length > 0;
    if (!anotherWasFirst) claimed.add(folder.id);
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
