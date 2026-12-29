import { statSync } from "node:fs";
import { join } from "node:path";
import { readLibraryId } from "../lib/library-id";
import type { PondPaths } from "../paths";
import { listRecentLibraries } from "./recent-libraries";

/** A Library in this computer's switcher, as any host of Pond finds it by id. */
export interface KnownLibrary {
  path: string;
  name: string;
  /** Null when the folder has never been opened in Pond, or can't be read and was never seen. */
  id: string | null;
  /** Whether it is the Library this computer has selected. */
  open: boolean;
  /** Whether its folder is on this computer and names its id. */
  available: boolean;
  lastOpened: number;
}

/** A Library whose folder went away keeps the id it was last seen with, so it can still be named. */
const knownIds = new Map<string, string>();

export async function knownLibraries({
  appData,
  libraryRoot,
}: Pick<PondPaths, "appData" | "libraryRoot">): Promise<Array<KnownLibrary>> {
  const entries = await listRecentLibraries(
    join(appData, "recent-libraries.json"),
    libraryRoot,
  );
  return entries.map(({ path, name, active, lastOpened, available }) => {
    let current: string | null = null;
    try {
      current = readLibraryId(path);
    } catch {
      available = false;
    }
    /** The id names files beside the index, so it must not be a path. */
    if (
      current === "." ||
      current === ".." ||
      (current && /[/\\\0]/.test(current))
    )
      current = null;
    if (current) knownIds.set(path, current);
    const id = current ?? knownIds.get(path) ?? null;
    return {
      path,
      name,
      id,
      open: active,
      available: available && !!current,
      lastOpened,
    };
  });
}

/**
 * Whether Pond has built this Library's index on this computer. Asked apart from the list,
 * after the caller has checked that it may reach the Library: the index is never touched before.
 */
export function isLibraryIndexed(
  { indexesDir }: Pick<PondPaths, "indexesDir">,
  id: string | null,
): boolean {
  return (
    !!id &&
    !!statSync(join(indexesDir, id + ".db"), {
      throwIfNoEntry: false,
    })?.isFile()
  );
}
