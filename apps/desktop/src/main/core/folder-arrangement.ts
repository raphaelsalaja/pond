import { EMPTY_QUERY } from "@pond/schema/filters/types";
import type { ArrangeTarget } from "../../shared/arrange-target";
import type { OkResult } from "../../shared/query-contracts-shared";
import { getDb } from "../db";
import { arrangeSaves } from "../lib/arrange-saves";
import { activeLibraryId } from "./active-library-query";
import { collectDescendants, listFolders } from "./folders";
import { queryLibraryIds } from "./library-query";
import { updateFolderView } from "./prefs";

/** Moves Saves within a Folder's Custom Order. Pinned Saves stay where they are, since they show above it. */
export async function arrangeFolderSaves(input: {
  folderId: string;
  saveIds: ReadonlyArray<string>;
  target: ArrangeTarget;
}): Promise<OkResult> {
  const folders = await listFolders();
  if (!folders.some((folder) => folder.id === input.folderId)) {
    return { ok: false, error: "This folder no longer exists." };
  }
  const arranged = await updateFolderView(input.folderId, async (view) => {
    const order = view?.manualOrder ?? [];
    const pinned = new Set(view?.pinnedIds);
    const { ids } = await queryLibraryIds(
      await getDb(),
      activeLibraryId(),
      {
        query: EMPTY_QUERY,
        sortKey: "manual",
        scope: {
          folderIds:
            view?.includeSubfolders === false
              ? [input.folderId]
              : collectDescendants(input.folderId, folders),
        },
      },
      order,
    );
    const manualOrder = arrangeSaves({
      order: [...order, ...ids],
      contents: ids.filter((id) => !pinned.has(id)),
      moving: input.saveIds,
      target: input.target,
    });
    return manualOrder && { manualOrder };
  });
  return arranged
    ? { ok: true }
    : { ok: false, error: "That save is no longer in this folder." };
}
