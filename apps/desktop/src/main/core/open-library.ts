import { guestLibrary } from "../database/guest";
import { openLibrary, shownLibrary } from "../db";
import type { Db } from "../db";
import { libraryNameFromPath } from "../lib/library-id";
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
  const { paths, db } = await openLibrary();
  return { id: paths.libraryId, paths, db };
}

/**
 * Runs `run` in the Library the window shows, and keeps it there: what `run` awaits still
 * works on that Library after another opens, and fails on its closed index rather than
 * reading or editing the Library that took its place. Inside a Library already, runs as is.
 */
export async function inOpenLibrary<T>(run: () => Promise<T>): Promise<T> {
  if (guestLibrary.getStore()) return run();
  return enter(await openLibrary(), run);
}

/**
 * As `inOpenLibrary`, for a call that can come before a Library is open or while none can
 * be: it never opens one, and with none open `run` works as it always has.
 */
export function inShownLibrary<T>(run: () => Promise<T>): Promise<T> {
  const shown = shownLibrary();
  if (!shown || guestLibrary.getStore()) return run();
  return enter(shown, run);
}

function enter<T>(
  { paths, db }: { paths: PondPaths; db: Db },
  run: () => Promise<T>,
): Promise<T> {
  return guestLibrary.run(
    {
      paths,
      db,
      library: {
        id: paths.libraryId,
        name: libraryNameFromPath(paths.libraryRoot),
      },
      open: true,
    },
    run,
  );
}
