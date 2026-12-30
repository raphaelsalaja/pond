import { saves } from "@pond/schema/db";
import { eq } from "drizzle-orm";
import type { BulkEdit } from "../../shared/bulk-contracts";
import { activeLibraryId } from "../core/active-library-query";
import { executeTransaction } from "../core/executor";
import { hasUserTitle } from "../core/user-metadata";
import { getDb } from "../db";
import type { Db } from "../db";
import { bulkQueries } from "../ipc/queries/bulk";
import { foldersQueries } from "../ipc/queries/folders";
import { PondError } from "../lib/pond-error";

export type FolderAssignment = {
  saveIds: Array<string>;
  addIds: Array<string>;
  removeIds: Array<string>;
};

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
}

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
