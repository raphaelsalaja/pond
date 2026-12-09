import { saves } from "@pond/schema/db";
import { EMPTY_QUERY } from "@pond/schema/filters";
import { and, sql } from "drizzle-orm";
import { z } from "zod";
import type { SplitPostSummary } from "../../shared/split-posts";
import type { Db } from "../db";
import { libraryQueryWhere, librarySortColumn } from "./library-query";

const MemberRowSchema = z.object({
  id: z.string(),
  source: z.string(),
  key: z.string(),
  title: z.string().nullable(),
  savedAt: z.number(),
});
const CountRowSchema = z.object({ n: z.number() });

/** Each Save split from a post has one `post` row naming it as `<source>:<sourceId>`. */
const members = sql`save_relations r join ${saves} on ${saves.id} = r.save_id`;

function splitMembersWhere(hiddenFolderIds: ReadonlyArray<string>) {
  return and(
    sql`r.kind = 'post'`,
    libraryQueryWhere({ query: EMPTY_QUERY }, hiddenFolderIds),
  );
}

/** A post with one live Save left is no longer a gallery, so it drops out of Split Posts. */
export function querySplitPosts(
  db: Db,
  hiddenFolderIds: ReadonlyArray<string> = [],
): Array<SplitPostSummary> {
  const rows = z.array(MemberRowSchema).parse(
    db.all(
      sql`select ${saves.id} as id, ${saves.source} as source, r.target as key,
        ${saves.title} as title, ${saves.savedAt} as savedAt
        from ${members}
        where ${splitMembersWhere(hiddenFolderIds)}
        order by r.target, ${librarySortColumn("post")}, ${saves.id} desc`,
    ),
  );
  const posts = new Map<string, SplitPostSummary>();
  for (const row of rows) {
    const post = posts.get(row.key);
    if (!post) {
      posts.set(row.key, {
        key: row.key,
        source: row.source,
        title: row.title,
        saveIds: [row.id],
        savedAt: row.savedAt,
      });
      continue;
    }
    post.saveIds.push(row.id);
    post.title ??= row.title;
    post.savedAt = Math.max(post.savedAt, row.savedAt);
  }
  return [...posts.values()]
    .filter((post) => post.saveIds.length > 1)
    .sort((a, b) => b.savedAt - a.savedAt || a.key.localeCompare(b.key));
}

export function countSplitPosts(
  db: Db,
  hiddenFolderIds: ReadonlyArray<string> = [],
): number {
  return CountRowSchema.parse(
    db.get(
      sql`select count(*) as n from (
        select 1 from ${members}
        where ${splitMembersWhere(hiddenFolderIds)}
        group by r.target
        having count(*) > 1
      )`,
    ),
  ).n;
}
