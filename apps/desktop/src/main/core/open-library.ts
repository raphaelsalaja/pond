import { getDb } from "../db";
import type { Db } from "../db";
import { resolvePaths } from "../paths";
import type { PondPaths } from "../paths";

/** A Library this process has open: which one, where its files are, and its index. */
export interface OpenLibrary {
  id: string;
  paths: PondPaths;
  db: Db;
}

/**
 * The Library the running code works on: the visited one inside a visit, else the one the
 * window has open. Background work calls this once, where it starts, and keeps the answer,
 * so a run that outlives a Library switch stays in the Library it started in.
 */
export async function currentLibrary(): Promise<OpenLibrary> {
  const db = await getDb();
  /** Read with no await after the index, so both answer for the same Library. */
  const paths = resolvePaths();
  return { id: paths.libraryId, paths, db };
}
