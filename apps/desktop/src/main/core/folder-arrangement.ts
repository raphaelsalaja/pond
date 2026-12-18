import { EMPTY_QUERY } from "@pond/schema/filters/types";
import type { ArrangeTarget } from "../../shared/arrange-target";
import {
  customOrder,
  folderPositions,
  movedPositions,
} from "../../shared/custom-order";
import type { OkResult } from "../../shared/query-contracts-shared";
import { getDb } from "../db";
import { arrangeSaves } from "../lib/arrange-saves";
import { activeLibraryId } from "./active-library-query";
import { collectDescendants, listFolders } from "./folders";
import { queryLibraryIds } from "./library-query";
import { updateFolderView } from "./prefs";

/**
 * Moves Saves within a Folder's Custom Order. Pinned Saves stay where they are, since they show above it.
 * Only the Saves that moved get new keys, so a move made on another Mac at the same time stays too.
 */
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
    const positions = folderPositions(view);
    const order = customOrder({ positions });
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
    const contents = ids.filter((id) => !pinned.has(id));
    const after = arrangeSaves({
      order: [...order, ...ids],
      contents,
      moving: input.saveIds,
      target: input.target,
    });
    if (!after) return null;
    const shown = new Set(contents);
    const moving = new Set(input.saveIds.filter((id) => shown.has(id)));
    return {
      positions: {
        ...view?.positions,
        ...movedPositions(positions, after, moving),
      },
    };
  });
  return arranged
    ? { ok: true }
    : { ok: false, error: "That save is no longer in this folder." };
}
