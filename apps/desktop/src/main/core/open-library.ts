import type { SyncAction } from "@pond/schema/db";
import {
  guestLibrary,
  outsideLibrary,
  untilLibraryOpens,
  visitedLibrary,
} from "../database/guest";
import { besideLibrary, openLibrary, shownLibrary } from "../db";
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
 * Runs `run` in `library`, whichever Library the caller is in. For background work that
 * keeps the Library it started in and is woken from outside any: a timer armed by the
 * computer waking still works on its own Library.
 */
export function inKeptLibrary<T>(
  library: OpenLibrary,
  run: () => Promise<T>,
): Promise<T> {
  return enter(library, run);
}

/**
 * Runs a window's call in the Library the window shows. The call starts from no Library,
 * whatever it inherited from where its listener was made, so it never stays in one that
 * has closed. It never opens a Library: with none open yet, `run` works on the one that
 * opens, which its own reads wait for.
 */
export function inShownLibrary<T>(run: () => Promise<T>): Promise<T> {
  return outsideLibrary(() => {
    const shown = shownLibrary();
    return shown ? enter(shown, run) : untilLibraryOpens(run);
  });
}

/**
 * Runs `run` in a Library this process has open beside the one the window shows. What `run`
 * awaits stays in that Library, and fails on its closed index once it closes. An edit made
 * there reaches `onSyncAction` only: the window, listeners and background work of the
 * Library shown never hear of it.
 */
export async function inLibraryBeside<T>(
  libraryId: string,
  run: () => Promise<T>,
  onSyncAction?: (action: SyncAction) => void,
): Promise<T> {
  const library = besideLibrary(libraryId);
  if (!library) throw new Error("That Library isn't open beside this one.");
  const { paths, db, lost } = library;
  return outsideLibrary(() =>
    guestLibrary.run(
      {
        paths,
        db,
        library: {
          id: paths.libraryId,
          name: libraryNameFromPath(paths.libraryRoot),
        },
        lost,
        onSyncAction,
      },
      run,
    ),
  );
}

/**
 * Makes a scheduled job that works on the Library run in the one the window shows when
 * the job starts. A run still going when another Library opens stays in the first, and
 * stops at its closed index.
 */
export function libraryJob<T>(job: () => Promise<T> | T): () => Promise<void> {
  return () =>
    inShownLibrary(async () => {
      await job();
    });
}

/**
 * Whether the Library the running code is in is still open. Work that waits out a Library
 * change asks this before it carries on: inside a Library its folder never changes, so only
 * the index tells it that the Library has closed. Outside any Library there is nothing to
 * have closed.
 */
/** Whether the caller works in a Library a second window shows, not the first window's. */
export function inSecondWindowLibrary(): boolean {
  const visited = visitedLibrary();
  return visited !== undefined && besideLibrary(visited.library.id) !== null;
}

export function libraryStillOpen(): boolean {
  const library = guestLibrary.getStore();
  return !library || library.db.$raw.open;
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
