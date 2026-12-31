import { saves } from "@pond/schema/db";
import { eq } from "drizzle-orm";
import type { BulkEdit } from "../../shared/bulk-contracts";
import { libraryAccess } from "../../shared/mcp-access";
import { activeLibraryId } from "../core/active-library-query";
import { executeTransaction } from "../core/executor";
import { isLibraryIndexed, knownLibraries } from "../core/known-libraries";
import {
  editLibrary,
  libraryHandle,
  readLibrary,
} from "../core/library-handle";
import type { LibraryHandle } from "../core/library-handle";
import { inLibraryBeside, inOpenLibrary } from "../core/open-library";
import { readAgentPrefs } from "../core/prefs";
import { hasUserTitle } from "../core/user-metadata";
import { outsideLibrary } from "../database/guest";
import { libraryHost } from "../database/lifecycle";
import { besideLibrary, getDb } from "../db";
import type { Db } from "../db";
import { bulkQueries } from "../ipc/queries/bulk";
import { foldersQueries } from "../ipc/queries/folders";
import { savedViewsQueries } from "../ipc/queries/saved-views";
import { tagGroupsQueries } from "../ipc/queries/tag-groups";
import { tagsQueries } from "../ipc/queries/tags";
import { PondError } from "../lib/pond-error";
import { resolvePaths } from "../paths";
import type { PondPaths } from "../paths";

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
  /** Gives a Save the name the user chose, and keeps it over names fetched later. */
  renameSave(input: {
    id: string;
    title: string;
  }): Promise<{ changed: number }>;
  /** Runs `run` in the open Library, and keeps it there if another opens meanwhile. */
  open?<T>(run: () => Promise<T>): Promise<T>;
  /**
   * Runs `run` in a Library that isn't the open one, where `getDb`, `bulkEdit` and
   * `assignFolders` then answer for that Library. Left out where only the open Library is served.
   */
  visit?<T>(id: string, use: LibraryUse, run: () => Promise<T>): Promise<T>;
  /** Refuses, as `visit` would, a Library that can't be visited for this use. */
  checkVisit?(id: string, use: LibraryUse): Promise<void>;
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
 * Which Libraries a request may reach while they aren't open. The only place that decides
 * it: today the per-Library switches under Settings, Model Context Protocol, as for
 * connected apps. Giving the Local API switches or a default of its own changes this alone.
 */
async function closedLibraryAccess(
  id: string,
): Promise<Record<LibraryUse, boolean>> {
  const access = libraryAccess(await readAgentPrefs(), id);
  return { read: access.search, edit: access.edit };
}

/**
 * Finds a Library the window doesn't have open and checks that a request may use it.
 * A server serves the one Library it was started on.
 */
async function visitableLibrary(
  id: string,
  use: LibraryUse,
  paths: PondPaths,
): Promise<LibraryHandle> {
  if (libraryHost() !== "app") {
    throw new PondError(
      "library_mismatch",
      "This Pond serves one Library, and the request names another.",
    );
  }
  const matches = (await knownLibraries(paths)).filter(
    (library) => library.id === id,
  );
  const [library] = matches;
  if (!library) {
    throw new PondError(
      "library_not_found",
      "No Library in Pond has this id. List them with `pond libraries list`, or GET /library/recent, and pass one's id.",
    );
  }
  if (matches.length > 1) {
    throw new PondError(
      "library_not_found",
      "More than one Library in Pond has this id, so it names no single one. Select the Library you mean in Pond and leave the id out.",
    );
  }
  if (!(await closedLibraryAccess(id))[use]) {
    throw new PondError(
      "forbidden",
      use === "edit"
        ? "Edit Library is off for this Library. Turn it on in Pond Settings, Model Context Protocol."
        : "Search Library is off for this Library. Turn it on in Pond Settings, Model Context Protocol.",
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
  return libraryHandle(paths.appData, library.path, id, library.name);
}

/** What a preview checks, so a request that can't run is refused before anyone confirms it. */
async function checkVisit(id: string, use: LibraryUse): Promise<void> {
  await visitableLibrary(id, use, resolvePaths());
}

/** Reads or edits a Library the window doesn't have open, for a request that names it. */
export async function visitLibrary<T>(
  id: string,
  use: LibraryUse,
  run: () => Promise<T>,
  waitMs = HOLDER_WAIT_MS,
): Promise<T> {
  /** Read here: inside the visit, the paths are the visited Library's. */
  const paths = resolvePaths();
  const handle = await visitableLibrary(id, use, paths);
  /**
   * The app only visits: it lets go after the edit, as an agent does. The wait for the hold
   * can be seconds, so what allowed the edit is checked again once the Library is held.
   */
  const edit = (wait: number) =>
    editLibrary(handle, { host: "agent", waitMs: wait }, async () => {
      const current = await visitableLibrary(id, use, paths);
      if (current.paths.libraryRoot !== handle.paths.libraryRoot) {
        throw new PondError(
          "library_unavailable",
          "This Library moved. Run the request again.",
        );
      }
      return run();
    });
  let result = use === "edit" ? await edit(0) : await readLibrary(handle, run);
  /** An agent's edit ends in moments, so waiting helps. A server keeps its Library. */
  if (!result.ok && result.reason === "held" && result.by.host === "agent") {
    result = await edit(waitMs);
  }
  if (result.ok) return result.value;
  /** The index couldn't be copied for a read, which says nothing about who changed the Library. */
  if (result.reason === "unavailable") {
    throw new PondError(
      "library_unavailable",
      "Pond couldn't copy this Library's index. Check disk space, then run the request again.",
    );
  }
  /** The Library's files are newer than this computer's index. Pond can't tell what changed them. */
  if (result.reason === "stale") {
    throw new PondError(
      "library_unavailable",
      "This Library changed since Pond last opened it on this computer. Open it in Pond on this computer, then run the request again.",
    );
  }
  if (result.reason === "held" && result.by.host !== "agent") {
    throw new PondError(
      "library_held",
      result.by.host === "server"
        ? `A Pond server (process ${result.by.pid}) has this Library open and keeps it, so running this again won't help. Stop that server, or send the change through it.`
        : `Pond (process ${result.by.pid}) has this Library open and keeps it, so running this again won't help. Select this Library in Pond and leave the id out.`,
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
 * Reads or edits a Library a second window has open. This process holds it and has its
 * index open, so the request runs there as that window's own calls do. It is allowed by
 * the same switches as a Library no window has open.
 */
async function visitBeside<T>(
  id: string,
  use: LibraryUse,
  run: () => Promise<T>,
): Promise<T> {
  await visitableLibrary(id, use, resolvePaths());
  return inLibraryBeside(id, run);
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
  open: inOpenLibrary,
  visit: (id, use, run) =>
    besideLibrary(id) ? visitBeside(id, use, run) : visitLibrary(id, use, run),
  checkVisit,
  visitable: (operation) => VISITABLE.has(operation),
  async renameSave({ id, title }) {
    const db = await getDb();
    const row = db
      .select({ title: saves.title })
      .from(saves)
      .where(eq(saves.id, id))
      .get();
    if (!row || row.title === title) return { changed: 0 };
    /** The same change Rename Saves makes: the name, and the lock that keeps a later fetch from replacing it. */
    await executeTransaction({
      kind: "update",
      model: "save",
      id,
      titleLock: { before: hasUserTitle(id), after: true },
      patch: { title },
      before: { title: row.title },
      meta: { actor: "user", actorReason: "api:title" },
    });
    return { changed: 1 };
  },
};

/**
 * Runs `run` in the Library a request names: the open one when it names that or none,
 * else by visiting it. Rejects a Library this runtime can't visit.
 */
export function inLibrary<T>(
  runtime: Pick<ApiRuntime, "libraryId" | "open" | "visit">,
  requested: string | undefined,
  use: LibraryUse,
  run: () => Promise<T>,
): Promise<T> {
  /** A request starts from no Library, whatever its server inherited from where it was started. */
  return outsideLibrary(() => {
    if (!requested || requested === runtime.libraryId()) {
      return runtime.open ? runtime.open(run) : run();
    }
    if (!runtime.visit) return Promise.reject(mismatch());
    return runtime.visit(requested, use, run);
  });
}

/**
 * For a route that works on the open Library alone: refuses a request that names another,
 * so it is never answered for a Library other than the one asked for.
 */
export function openLibraryOnly(
  runtime: Pick<ApiRuntime, "libraryId">,
  requested: string | undefined,
): void {
  if (requested && requested !== runtime.libraryId()) {
    throw new PondError(
      "library_mismatch",
      "This route answers for the open Library only. Select that Library in Pond, or leave libraryId out.",
    );
  }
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
