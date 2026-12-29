import type { BulkEdit } from "../../shared/bulk-contracts";
import { libraryAccess } from "../../shared/mcp-access";
import { activeLibraryId } from "../core/active-library-query";
import { isLibraryIndexed, knownLibraries } from "../core/known-libraries";
import {
  editLibrary,
  libraryHandle,
  readLibrary,
} from "../core/library-handle";
import { readAgentPrefs } from "../core/prefs";
import { libraryHost } from "../database/lifecycle";
import { getDb } from "../db";
import type { Db } from "../db";
import { bulkQueries } from "../ipc/queries/bulk";
import { foldersQueries } from "../ipc/queries/folders";
import { savedViewsQueries } from "../ipc/queries/saved-views";
import { tagGroupsQueries } from "../ipc/queries/tag-groups";
import { tagsQueries } from "../ipc/queries/tags";
import { PondError } from "../lib/pond-error";
import { resolvePaths } from "../paths";

export type FolderAssignment = {
  saveIds: Array<string>;
  addIds: Array<string>;
  removeIds: Array<string>;
};

/** What a request does to the Library it names. */
export type LibraryUse = "read" | "edit";

export interface ApiRuntime {
  getDb(): Promise<Db>;
  libraryId(): string;
  bulkEdit(input: BulkEdit): Promise<{ changed: number }>;
  assignFolders(input: FolderAssignment): Promise<void>;
  /**
   * Runs `run` in a Library that isn't the open one, where `getDb`, `bulkEdit` and
   * `assignFolders` then answer for that Library. Left out where only the open Library is served.
   */
  visit?<T>(id: string, use: LibraryUse, run: () => Promise<T>): Promise<T>;
  /** Whether an operation can run in a visited Library. The rest need the Library's own host. */
  visitable?(operation: string): boolean;
}

/** An edit takes milliseconds, so a longer wait means another process's edit is stuck. */
const HOLDER_WAIT_MS = 10_000;

function mismatch(): PondError {
  return new PondError(
    "library_mismatch",
    "The active Library changed. Run the request again.",
  );
}

/**
 * Reads or edits a Library the window doesn't have open, for a request that names it.
 * The switches under Settings > Connected Apps decide which Libraries can be reached this
 * way, as they do for connected apps. A server serves the one Library it was started on.
 */
export async function visitLibrary<T>(
  id: string,
  use: LibraryUse,
  run: () => Promise<T>,
  waitMs = HOLDER_WAIT_MS,
): Promise<T> {
  if (libraryHost() !== "app") throw mismatch();
  const paths = resolvePaths();
  const matches = (await knownLibraries(paths)).filter(
    (library) => library.id === id,
  );
  const [library] = matches;
  if (!library || matches.length > 1) throw mismatch();
  const access = libraryAccess(await readAgentPrefs(), id);
  if (!(use === "edit" ? access.edit : access.search)) {
    throw new PondError(
      "forbidden",
      use === "edit"
        ? "Edit Library is off for this Library. Turn it on in Settings > Connected Apps."
        : "Search Library is off for this Library. Turn it on in Settings > Connected Apps.",
    );
  }
  if (!library.available || !isLibraryIndexed(paths, id)) {
    throw new PondError(
      "library_unavailable",
      library.available
        ? "Open this Library in Pond once on this computer, then run the request again."
        : "This Library isn't on this computer.",
    );
  }
  const handle = libraryHandle(paths.appData, library.path, id, library.name);
  const result =
    use === "edit"
      ? /** The app only visits: it lets go after the edit, as an agent does. */
        await editLibrary(handle, { host: "agent", waitMs }, run)
      : await readLibrary(handle, run);
  if (result.ok) return result.value;
  if (result.reason === "stale" || result.reason === "unavailable") {
    throw new PondError(
      "library_unavailable",
      "This Library changed on another computer. Open it in Pond on this computer, then run the request again.",
    );
  }
  throw new PondError(
    "library_busy",
    result.reason === "taken"
      ? "Pond opened this Library during the change and put it back as it was. Run the request again."
      : "Another process is editing this Library. Run the request again in a moment.",
  );
}

/**
 * The operations that read and organize: Saves, Folders, saved views, tags and tag groups.
 * The same set a connected app runs in a Library that isn't open. Everything else fetches,
 * syncs, or works on files and settings that belong to the Library's own host.
 */
const VISITABLE: ReadonlySet<string> = new Set(
  Object.keys({
    ...bulkQueries,
    ...foldersQueries,
    ...savedViewsQueries,
    ...tagGroupsQueries,
    ...tagsQueries,
  }),
);

export const apiRuntime: ApiRuntime = {
  getDb,
  libraryId: activeLibraryId,
  async bulkEdit(input) {
    const { changed } = await bulkQueries["saves.bulkEdit"](input);
    return { changed };
  },
  async assignFolders(input) {
    await foldersQueries["folders.assign"](input);
  },
  visit: (id, use, run) => visitLibrary(id, use, run),
  visitable: (operation) => VISITABLE.has(operation),
};

/**
 * Runs `run` in the Library a request names: the open one when it names that or none,
 * else by visiting it. Rejects a Library this runtime can't visit.
 */
export function inLibrary<T>(
  runtime: Pick<ApiRuntime, "libraryId" | "visit">,
  requested: string | undefined,
  use: LibraryUse,
  run: () => Promise<T>,
): Promise<T> {
  if (!requested || requested === runtime.libraryId()) return run();
  if (!runtime.visit) return Promise.reject(mismatch());
  return runtime.visit(requested, use, run);
}

/** Rejects requests pinned to a Library that is no longer active. */
export function requireLibrary(
  runtime: ApiRuntime,
  requested: string | undefined,
): string {
  const active = runtime.libraryId();
  if (requested && requested !== active) {
    throw new PondError(
      "library_mismatch",
      "The active Library changed. Run the request again.",
    );
  }
  return active;
}
