import { saves } from "@pond/schema/db";
import { and, eq, not } from "drizzle-orm";
import type { LibraryQueryRequest } from "../../shared/library-query";
import type { Db } from "../db";
import { compileKeywordWhere, isPlainKeywordSearch } from "./keyword-query";
import { libraryQueryWhere } from "./library-query";
import { retrievalStore } from "./library-retrieval";
import { lockedNoteWhere } from "./note-saves";
import type { VersionedVector } from "./query-embeddings";

const RELATED_LIMIT = 100;

/**
 * The furthest cosine distance from `encodeDistinctSearch` that still counts as related.
 *
 * Set on two sets of labelled searches: at 1.03, 94% and 80% of right answers stay,
 * with 2% and 0.9% of wrong ones. Lower loses right answers faster than it loses wrong ones.
 */
const TEXT_CUTOFF = 1.03;

/** Operators, quotes, fields and a narrowed field list ask for exact matches, so nothing is added to them. */
export function isRelatedSearch(request: LibraryQueryRequest): boolean {
  return (
    request.keywordScopes === undefined &&
    isPlainKeywordSearch(request.keywords ?? "")
  );
}

/**
 * Saves the search's words don't find but its meaning does, closest first, within the same
 * filters as the word matches.
 */
export function queryRelatedIds(
  db: Db,
  request: LibraryQueryRequest,
  search: VersionedVector,
): Array<string> {
  const matches = compileKeywordWhere(request.keywords ?? "");
  if (!matches || !isRelatedSearch(request)) return [];
  const scope = and(
    libraryQueryWhere({ ...request, keywords: undefined }),
    not(matches),
    /** A locked Note's vector was made from its words, so it never finds it. */
    not(lockedNoteWhere()),
  );
  return retrievalStore(db)
    .neighbors(
      "text",
      search.vector,
      RELATED_LIMIT,
      and(scope, eq(saves.embeddingModel, search.model)),
    )
    .filter((hit) => hit.distance <= TEXT_CUTOFF)
    .map((hit) => hit.id);
}
