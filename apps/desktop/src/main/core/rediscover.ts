import { LIKELY_SENSITIVE_THRESHOLD } from "@pond/schema/content-safety";
import { saves } from "@pond/schema/db";
import { EMPTY_QUERY } from "@pond/schema/filters";
import { and, lte, sql } from "drizzle-orm";
import type { Db } from "../db";
import { libraryQueryWhere } from "./library-query";

const MIN_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SAMPLE_SIZE = 200;

export interface RediscoverOptions {
  /** Saves shown before, oldest first. */
  recentIds: ReadonlyArray<string>;
  /** Leaves out Saves whose thumbnails the Library blurs. */
  hideSensitive: boolean;
  now?: number;
  random?: () => number;
}

/** Each sign that someone cared about a Save adds 2, and an image or video doubles the total. */
const weight = sql<number>`(
  1
  + 2 * (json_array_length(${saves.tags}) > 0)
  + 2 * (trim(coalesce(${saves.notes}, '')) <> '')
  + 2 * (coalesce(${saves.rating}, 0) > 0)
  + 2 * ${saves.favorite}
  + 2 * (instr(${saves.listKinds}, '"liked"') > 0 and instr(${saves.listKinds}, '"saved"') > 0)
  + 2 * exists (select 1 from save_folders sf where sf.save_id = ${saves.id})
) * (case when ${saves.mediaType} in ('image', 'video') then 2 else 1 end)`;

/** Narrow indexes answer this, so a Library with thousands of Saves in the Inbox or Trash stays fast. */
const settled = sql`${saves}.rowid not in (
  select rowid from saves where inbox_state in ('review', 'snoozed')
  union all
  select rowid from saves where deleted_at is not null
)`;

function eligible(
  db: Db,
  saveIds: Array<string>,
  before: Date,
  hideSensitive: boolean,
) {
  return db
    .select({ id: saves.id, weight })
    .from(saves)
    .where(
      and(
        libraryQueryWhere({ query: EMPTY_QUERY, scope: { saveIds } }),
        settled,
        lte(saves.savedAt, before),
        hideSensitive
          ? sql`coalesce(${saves.sensitiveScore}, 0) < ${LIKELY_SENSITIVE_THRESHOLD}`
          : undefined,
      ),
    )
    .all();
}

/**
 * Picks one settled Save from at least 30 days ago, or the one shown longest ago once every other has been shown.
 * @remarks Rows are wide, so IDs come from indexes and only a random sample of rows is read and weighted.
 */
export function pickOlderSave(
  db: Db,
  {
    recentIds,
    hideSensitive,
    now = Date.now(),
    random = Math.random,
  }: RediscoverOptions,
): string | null {
  const before = new Date(now - MIN_AGE_MS);
  const recent = new Set(recentIds);
  const ids = db
    .select({ id: saves.id })
    .from(saves)
    .where(and(lte(saves.savedAt, before), settled))
    .all()
    .flatMap(({ id }) => (recent.has(id) ? [] : [id]));

  while (ids.length > 0) {
    const sample: Array<string> = [];
    while (sample.length < SAMPLE_SIZE && ids.length > 0) {
      const index = Math.floor(random() * ids.length);
      const id = ids[index];
      const last = ids.pop();
      if (id === undefined || last === undefined) break;
      if (index < ids.length) ids[index] = last;
      sample.push(id);
    }
    const rows = eligible(db, sample, before, hideSensitive);
    const total = rows.reduce((sum, row) => sum + row.weight, 0);
    let left = random() * total;
    for (const row of rows) {
      left -= row.weight;
      if (left < 0) return row.id;
    }
  }

  const shown = new Set(
    eligible(db, [...recentIds], before, hideSensitive).map((row) => row.id),
  );
  return recentIds.find((id) => shown.has(id)) ?? null;
}
