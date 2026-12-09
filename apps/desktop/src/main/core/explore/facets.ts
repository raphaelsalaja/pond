import { saves } from "@pond/schema/db";
import { FIELD_DESCRIPTORS } from "@pond/schema/filters/fields";
import { and, isNull, sql } from "drizzle-orm";
import type {
  ExploreFacet,
  ExploreFacets,
} from "../../../shared/explore-layout";
import type { Db } from "../../db";

/** The Library's Type, as its filter computes it in SQL. */
const KIND = FIELD_DESCRIPTORS.type.sqlProjection?.() ?? sql`''`;

/** Packs one string per Save as a list of distinct values and an index into it per Save, -1 where there is none. */
function facet(
  values: ReadonlyArray<string | null>,
  key = (value: string) => value,
): ExploreFacet {
  const labels: Array<string> = [];
  const index = new Map<string, number>();
  const of = new Int32Array(values.length);
  for (const [i, raw] of values.entries()) {
    const value = raw?.trim() ?? "";
    if (!value) {
      of[i] = -1;
      continue;
    }
    const k = key(value);
    let at = index.get(k);
    if (at === undefined) {
      at = labels.length;
      labels.push(value);
      index.set(k, at);
    }
    of[i] = at;
  }
  return { labels, of };
}

/**
 * What Explore can gather and filter a scope's map by, for every Save on it: when it was saved, its source, its author
 * and its kind, which is the Library's Type. Authors match without regard to case and show as first met.
 */
export function exploreFacets(
  db: Db,
  scope: string,
  version: string,
): ExploreFacets {
  const rows = db
    .select({
      id: saves.id,
      savedAt: sql<number>`${saves.savedAt}`,
      source: saves.source,
      author: saves.author,
      kind: sql<string>`${KIND}`,
    })
    .from(saves)
    .where(
      and(
        isNull(saves.deletedAt),
        sql`${saves.id} IN (SELECT save_id FROM explore_positions WHERE scope = ${scope} AND version = ${version})`,
      ),
    )
    .all();
  return {
    ids: rows.map((row) => row.id),
    savedAt: Float64Array.from(rows, (row) => row.savedAt),
    source: facet(rows.map((row) => row.source)),
    author: facet(
      rows.map((row) => row.author),
      (value) => value.toLowerCase(),
    ),
    kind: facet(rows.map((row) => row.kind)),
  };
}
