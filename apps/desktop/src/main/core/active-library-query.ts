import { customOrder } from "../../shared/custom-order";
import type { LibraryQueryRequest } from "../../shared/library-query";
import { getDb } from "../db";
import { resolvePaths } from "../paths";
import { queryLibraryIds, queryLibraryPage } from "./library-query";
import { getPrefs } from "./prefs";
import { encodeDistinctSearch } from "./query-embeddings";
import { isRelatedSearch, queryRelatedIds } from "./related-search";

export function activeLibraryId(): string {
  return resolvePaths().libraryId;
}

async function activeScope(request: LibraryQueryRequest) {
  const view = request.orderFolderId
    ? (await getPrefs()).folderViews[request.orderFolderId]
    : undefined;
  return [
    await getDb(),
    activeLibraryId(),
    request,
    request.sortKey === "manual" ? customOrder(view) : [],
    view?.pinnedIds ?? [],
  ] as const;
}

export async function queryActiveLibraryPage(request: LibraryQueryRequest) {
  return queryLibraryPage(...(await activeScope(request)));
}

export async function queryActiveLibraryIds(request: LibraryQueryRequest) {
  return queryLibraryIds(...(await activeScope(request)));
}

/** The Saves to list under the word matches: close in meaning, closest first, and none of them a word match. */
export async function queryActiveRelatedIds(
  request: LibraryQueryRequest,
): Promise<{ ids: Array<string>; ready: boolean }> {
  if (!isRelatedSearch(request)) return { ids: [], ready: true };
  const search = await encodeDistinctSearch(request.keywords ?? "");
  if (search === "loading") return { ids: [], ready: false };
  return {
    ids: queryRelatedIds(await getDb(), request, search),
    ready: true,
  };
}
