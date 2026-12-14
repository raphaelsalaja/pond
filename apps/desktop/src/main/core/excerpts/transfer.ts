import { cp, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { createFile } from "../../lib/atomic-file";
import { listExcerpts } from "./excerpt-index";
import {
  EXCERPTS_DIR,
  excerptFileName,
  excerptFilesDir,
  excerptIdFromFileName,
  parseExcerptFile,
  serializeExcerpt,
} from "./format";

/** How many Excerpts one Save carries along at most. */
const PER_SOURCE = 1000;

/**
 * Copies the Excerpts kept from these Saves into `excerpts/` of an export,
 * with their images, as the files they are in the Library.
 */
export async function exportExcerpts(
  sqlite: Database.Database,
  libraryRoot: string,
  saveIds: ReadonlyArray<string>,
  destination: string,
): Promise<number> {
  const from = join(libraryRoot, EXCERPTS_DIR);
  const to = join(destination, EXCERPTS_DIR);
  let copied = 0;
  for (const sourceId of new Set(saveIds)) {
    for (const excerpt of listExcerpts(sqlite, {
      sourceId,
      limit: PER_SOURCE,
    })) {
      const file = excerptFileName(excerpt.id);
      const text = await readFile(join(from, file), "utf8").catch(() => null);
      if (text === null) continue;
      await mkdir(to, { recursive: true });
      await createFile(join(to, file), text, "excerpt");
      const images = excerptFilesDir(excerpt.id);
      if (await stat(join(from, images)).catch(() => null)) {
        await cp(join(from, images), join(to, images), { recursive: true });
      }
      copied += 1;
    }
  }
  return copied;
}

/**
 * Adds an export's Excerpts to a Library, each pointing at the Save its
 * source became there. An Excerpt whose source didn't come along, or that
 * the Library already has, is left out. Returns how many were added.
 */
export async function importExcerpts(
  packageRoot: string,
  libraryRoot: string,
  saveIds: ReadonlyMap<string, string>,
): Promise<number> {
  const from = join(packageRoot, EXCERPTS_DIR);
  const to = join(libraryRoot, EXCERPTS_DIR);
  const names = await readdir(from).catch(() => []);
  let added = 0;
  for (const name of names) {
    const id = excerptIdFromFileName(name);
    if (!id) continue;
    const parsed = parseExcerptFile(await readFile(join(from, name), "utf8"));
    if (!parsed.ok || parsed.excerpt.id !== id) continue;
    const source = saveIds.get(parsed.excerpt.source);
    if (!source) continue;
    await mkdir(to, { recursive: true });
    const images = excerptFilesDir(id);
    const target = join(to, name);
    if (await stat(target).catch(() => null)) continue;
    if (await stat(join(from, images)).catch(() => null)) {
      await cp(join(from, images), join(to, images), {
        recursive: true,
        force: false,
      });
    }
    const text = serializeExcerpt({ ...parsed.excerpt, source }, parsed.extra);
    if (await createFile(target, text, "excerpt")) added += 1;
  }
  return added;
}
