import { saves } from "@pond/schema/db";
import { and, eq, not } from "drizzle-orm";
import type { LibraryQueryRequest } from "../../shared/library-query";
import type { Db } from "../db";
import { reciprocalRankFusion } from "../lib/rank-fusion";
import { compileKeywordWhere, isPlainKeywordSearch } from "./keyword-query";
import { libraryQueryWhere } from "./library-query";
import { retrievalStore } from "./library-retrieval";
import { lockedNoteWhere } from "./note-saves";
import type { QueryEmbeddings } from "./query-embeddings";

const RELATED_LIMIT = 100;

/**
 * The furthest cosine distance from `encodeDistinctSearch` that still counts as related, set on
 * labelled searches.
 *
 * Text: at 1.03, 94% and 80% of right answers stay on two sets, with 2% and 0.9% of wrong ones.
 * Media: at 0.98, 95% of right photos and 99% of right drawings stay, with 0.8% and 0.2% of wrong
 * ones. Video and speech fall in the same range. Lower loses right answers faster than wrong ones.
 */
const CUTOFFS = { text: 1.03, media: 0.98 };

/** Operators, quotes, fields and a narrowed field list ask for exact matches, so nothing is added to them. */
export function isRelatedSearch(request: LibraryQueryRequest): boolean {
  return (
    request.keywordScopes === undefined &&
    isPlainKeywordSearch(request.keywords ?? "")
  );
}

/**
 * Saves the search's words don't find but its meaning does, closest first, within the same
 * filters as the word matches. A Save can be close by what it says, by what it shows, or both.
 */
export function queryRelatedIds(
  db: Db,
  request: LibraryQueryRequest,
  search: QueryEmbeddings,
): Array<string> {
  const matches = compileKeywordWhere(request.keywords ?? "");
  if (!matches || !isRelatedSearch(request)) return [];
  const scope = and(
    libraryQueryWhere({ ...request, keywords: undefined }),
    not(matches),
    /** A locked Note's vector was made from its words, so it never finds it. */
    not(lockedNoteWhere()),
  );
  const store = retrievalStore(db);
  const ranked: Array<Array<string>> = [];
  for (const kind of ["text", "media"] as const) {
    const channel = search[kind];
    if (!channel) continue;
    const model = kind === "text" ? saves.embeddingModel : saves.clipModel;
    ranked.push(
      store
        .neighbors(
          kind,
          channel.vector,
          RELATED_LIMIT,
          and(scope, eq(model, channel.model)),
        )
        .filter((hit) => hit.distance <= CUTOFFS[kind])
        .map((hit) => hit.id),
    );
  }
  /** Text and media distances sit in different ranges, so the lists join by rank. */
  return reciprocalRankFusion(ranked)
    .slice(0, RELATED_LIMIT)
    .map((hit) => hit.id);
}
