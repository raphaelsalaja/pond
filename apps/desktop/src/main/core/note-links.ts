import type { Db } from "../db";
import { walkRelations } from "./relations/walk";

/** Most Notes a Save's Details lists as mentioning it. */
const MENTION_LIMIT = 200;

/** The Saves whose Note links to `id` with `pond://item/<id>`, newest first. */
export function notesMentioning(db: Db, id: string): Array<string> {
  return walkRelations(db.$raw, [id], {
    links: ["mentioned-by"],
    limit: MENTION_LIMIT,
  }).map((step) => step.id);
}
