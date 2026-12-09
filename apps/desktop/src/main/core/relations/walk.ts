import type Database from "better-sqlite3";
import { z } from "zod";
import { drainSaveRelations } from "./save-relations";

/**
 * The ways one Save leads to another through `save_relations`, each read in
 * one direction from the Save being walked from.
 */
export const RELATION_LINKS = [
  "mentions",
  "mentioned-by",
  "split",
  "quotes",
  "quoted-by",
  "co-quotes",
  "links-to",
  "linked-by",
  "co-links",
  "duplicate",
] as const;
export type RelationLink = (typeof RELATION_LINKS)[number];

/**
 * Each query reads `seed(id)` and yields `(link, from_id, to_id)`. `CROSS JOIN`
 * keeps the few seeds as the outer loop; left to itself, the planner scans
 * every relation of a kind first.
 */
const LINK_SQL: Record<RelationLink, string> = {
  mentions: `SELECT 'mentions', r.save_id, r.target FROM seed
    CROSS JOIN save_relations r ON r.kind = 'mention' AND r.save_id = seed.id`,
  "mentioned-by": `SELECT 'mentioned-by', r.target, r.save_id FROM seed
    CROSS JOIN save_relations r ON r.kind = 'mention' AND r.target = seed.id`,
  split: `SELECT 'split', a.save_id, b.save_id FROM seed
    CROSS JOIN save_relations a ON a.kind = 'post' AND a.save_id = seed.id
    JOIN save_relations b ON b.kind = 'post' AND b.target = a.target`,
  quotes: `SELECT 'quotes', a.save_id, s.id FROM seed
    CROSS JOIN save_relations a ON a.kind = 'quote' AND a.save_id = seed.id
    JOIN saves s ON s.source = substr(a.target, 1, instr(a.target, ':') - 1)
      AND s.source_id = substr(a.target, instr(a.target, ':') + 1)`,
  "quoted-by": `SELECT 'quoted-by', s.id, r.save_id FROM seed
    CROSS JOIN saves s ON s.id = seed.id
    JOIN save_relations r ON r.kind = 'quote' AND r.target = s.source || ':' || s.source_id`,
  "co-quotes": `SELECT 'co-quotes', a.save_id, b.save_id FROM seed
    CROSS JOIN save_relations a ON a.kind = 'quote' AND a.save_id = seed.id
    JOIN save_relations b ON b.kind = 'quote' AND b.target = a.target`,
  "links-to": `SELECT 'links-to', a.save_id, s.id FROM seed
    CROSS JOIN save_relations a ON a.kind = 'card' AND a.save_id = seed.id
    JOIN saves s ON s.url = a.target`,
  "linked-by": `SELECT 'linked-by', s.id, r.save_id FROM seed
    CROSS JOIN saves s ON s.id = seed.id
    JOIN save_relations r ON r.kind = 'card' AND r.target = s.url`,
  "co-links": `SELECT 'co-links', a.save_id, b.save_id FROM seed
    CROSS JOIN save_relations a ON a.kind = 'card' AND a.save_id = seed.id
    JOIN save_relations b ON b.kind = 'card' AND b.target = a.target`,
  duplicate: `SELECT 'duplicate', seed.id,
      CASE WHEN r.save_id = seed.id THEN r.target ELSE r.save_id END
    FROM seed CROSS JOIN save_relations r ON r.kind = 'duplicate'
      AND (r.save_id = seed.id OR r.target = seed.id)`,
};

const StepRowSchema = z.object({
  link: z.enum(RELATION_LINKS),
  from_id: z.string(),
  to_id: z.string(),
});

export interface RelationStep {
  /** A live Save reached from the seeds. */
  id: string;
  /** How it was reached from `from`. */
  link: RelationLink;
  from: string;
  /** Hops from the nearest seed, starting at 1. */
  depth: number;
}

export interface WalkOptions {
  /** Which relations to follow; every one by default. */
  links?: ReadonlyArray<RelationLink>;
  /** Hops to take from the seeds. */
  depth?: number;
  /** Most Saves to return. */
  limit?: number;
}

/**
 * Live Saves related to `seeds`, nearest first and newest first within a hop.
 * Each Save is listed once, by the first relation that reaches it; the seeds
 * themselves and Saves in Trash are never listed, and a Save in Trash is not
 * walked through.
 */
export function walkRelations(
  sqlite: Database.Database,
  seeds: ReadonlyArray<string>,
  options: WalkOptions = {},
): Array<RelationStep> {
  const links = [...new Set(options.links ?? RELATION_LINKS)];
  const depth = options.depth ?? 1;
  const limit = options.limit ?? 200;
  if (links.length === 0 || seeds.length === 0 || limit <= 0) return [];
  /** Note text edited since the last read has its links queued, not yet indexed. */
  drainSaveRelations(sqlite);
  const statement = sqlite.prepare(`
    WITH seed(id) AS (SELECT value FROM json_each(?)),
    step(link, from_id, to_id) AS MATERIALIZED (${links.map((link) => LINK_SQL[link]).join("\nUNION ALL\n")})
    SELECT step.link, step.from_id, step.to_id
    FROM step CROSS JOIN saves t ON t.id = step.to_id
    WHERE t.deleted_at IS NULL
    ORDER BY t.saved_at DESC, t.id DESC
  `);
  const seen = new Set(seeds);
  const found: Array<RelationStep> = [];
  let frontier = [...seen];
  for (let hop = 1; hop <= depth && frontier.length > 0; hop += 1) {
    const rows = z
      .array(StepRowSchema)
      .parse(statement.all(JSON.stringify(frontier)));
    frontier = [];
    for (const row of rows) {
      if (seen.has(row.to_id)) continue;
      seen.add(row.to_id);
      frontier.push(row.to_id);
      found.push({
        id: row.to_id,
        link: row.link,
        from: row.from_id,
        depth: hop,
      });
      if (found.length >= limit) return found;
    }
  }
  return found;
}
