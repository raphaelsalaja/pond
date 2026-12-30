import type { QueryName } from "../shared/query-contracts";
import { activeLibraryId } from "./core/active-library-query";
import { registerPondOperations } from "./core/agent/operations";
import type { PondOperation } from "./core/agent/operations";
import { queryOperationAccess } from "./ipc/queries/agent-operation-access";
import { agentOperationsForQueries } from "./ipc/queries/agent-operations";
import { foldersQueries } from "./ipc/queries/folders";
import { savedViewsQueries } from "./ipc/queries/saved-views";
import { tagGroupsQueries } from "./ipc/queries/tag-groups";
import { tagsQueries } from "./ipc/queries/tags";

/**
 * Every operation a Pond server answers at `/api/v2/operations`, named one by one. A server
 * never registers the app's whole list: that holds settings, other Libraries and permanent deletes.
 * None of these deletes a Save or a file for good. `tags.convertToGroup` takes its tag off every Save, as `tags.delete` does. `folders.delete` does remove the folder, its
 * subfolders and their rules for good; its Saves stay, or go to Trash when `trashContainedSaves` is true.
 */
export const SERVER_OPERATIONS = [
  "folders.move",
  "folders.create",
  "folders.rename",
  "folders.delete",
  "tags.create",
  "tags.rename",
  "tags.merge",
  "tags.delete",
  "tags.convertToGroup",
  "tagGroups.list",
  "tagGroups.create",
  "tagGroups.rename",
  "tagGroups.merge",
  "tagGroups.delete",
  "tagGroups.addTags",
  "tagGroups.removeTag",
  "savedViews.create",
  "savedViews.rename",
  "savedViews.setRules",
  "savedViews.delete",
] as const satisfies ReadonlyArray<QueryName>;

/** The parts of a Library a client may organize through a server. */
const ORGANIZING = ["folders.", "tags.", "tagGroups.", "savedViews."];

/** Effects a server never offers: `bulkEdit` can purge, and `permanent` always does. */
const REFUSED_EFFECTS: ReadonlySet<string> = new Set([
  "hidden",
  "bulkEdit",
  "permanent",
]);

/** Why a server can't offer this operation, or null when it can. */
export function serverOperationRefusal(name: QueryName): string | null {
  if (!ORGANIZING.some((prefix) => name.startsWith(prefix))) {
    return `${name} does not organize a Library.`;
  }
  if (REFUSED_EFFECTS.has(queryOperationAccess[name])) {
    return `${name} is hidden or can delete for good.`;
  }
  return null;
}

/** Picks the server's operations out of a longer list, and throws when the list above names one a server must refuse. */
export function serverOperations(
  all: ReadonlyArray<PondOperation>,
  names: ReadonlyArray<QueryName> = SERVER_OPERATIONS,
): Array<PondOperation> {
  for (const name of names) {
    const refusal = serverOperationRefusal(name);
    if (refusal) throw new Error(`A Pond server can't offer this: ${refusal}`);
  }
  const allowed: ReadonlySet<string> = new Set(names);
  return all.filter((operation) => allowed.has(operation.name));
}

/** Gives the server's `/api/v2/operations` its short list. Nothing else registers operations in server mode. */
export function registerServerOperations(): void {
  registerPondOperations({
    operations: serverOperations(
      agentOperationsForQueries({
        ...foldersQueries,
        ...tagsQueries,
        ...tagGroupsQueries,
        ...savedViewsQueries,
      }),
    ),
    libraryId: activeLibraryId,
  });
}
