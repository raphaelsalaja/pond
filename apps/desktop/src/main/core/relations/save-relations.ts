import { linkedSaveIds } from "@shared/library-links";
import type Database from "better-sqlite3";
import { z } from "zod";
import { DUPLICATE_RELATIONS } from "../../../shared/duplicate-contracts";
import type {
  DuplicateDismissal,
  DuplicatePair,
} from "../../../shared/duplicate-contracts";

/** Raised when what the triggers write changes, so an older index rebuilds once. */
const RELATIONS_VERSION = 1;
const VERSION_MARK = `pond relations v${RELATIONS_VERSION}`;

/** Kinds read from a Save's own fields; the triggers keep these current. */
const DERIVED_KINDS = "('mention', 'post', 'quote', 'card')";

const INSERT =
  "INSERT OR IGNORE INTO save_relations (kind, save_id, target, detail)";

/**
 * Rows a Save states about others, read from `row`'s columns: `new` in a
 * trigger, or `saves` in a rebuild, which passes the table as `table`.
 */
function derivedRows(row: string, table?: string): string {
  const from = (...sources: Array<string>) => {
    const all = [table, ...sources].filter(Boolean);
    return all.length ? `FROM ${all.join(", ")}` : "";
  };
  /** `json_extract` throws on malformed JSON, which would fail the write that fired the trigger. */
  const read = (column: string, path: string) =>
    `json_extract(CASE WHEN json_valid(${row}.${column}) THEN ${row}.${column} END, '${path}')`;
  const splitId = read("raw_slim", "$.split.sourceId");
  const quotedSource = read("raw_json", "$.capture.quoted.source");
  const quotedId = read("raw_json", "$.capture.quoted.id");
  const card = read("raw_json", "$.capture.card.url");
  /** Most text has no links, so the parser only sees text that might. */
  const linkText = `CASE WHEN ${row}.description LIKE '%pond://item/%' THEN ${row}.description END`;
  return [
    `SELECT 'mention', ${row}.id, link.value, NULL
      ${from(`json_each(pond_note_links(${linkText})) AS link`)}
      WHERE link.value <> ${row}.id`,
    `SELECT 'post', ${row}.id, ${row}.source || ':' || ${splitId}, NULL ${from()}
      WHERE ${splitId} IS NOT NULL`,
    `SELECT 'quote', ${row}.id, ${quotedSource} || ':' || ${quotedId}, NULL ${from()}
      WHERE typeof(${quotedSource}) = 'text' AND ${quotedId} IS NOT NULL`,
    `SELECT 'card', ${row}.id, ${card}, NULL ${from()}
      WHERE typeof(${card}) = 'text' AND ${card} <> ''`,
  ]
    .map((select) => `${INSERT} ${select};`)
    .join("\n");
}

function triggerSql(): string {
  return `
    CREATE TRIGGER save_relations_ai AFTER INSERT ON saves BEGIN
      -- ${VERSION_MARK}
      ${derivedRows("new")}
    END;

    CREATE TRIGGER save_relations_au
    AFTER UPDATE OF description, raw_json, raw_slim, source ON saves
    WHEN old.description IS NOT new.description
      OR old.raw_json IS NOT new.raw_json
      OR old.raw_slim IS NOT new.raw_slim
      OR old.source IS NOT new.source
    BEGIN
      DELETE FROM save_relations WHERE save_id = old.id AND kind IN ${DERIVED_KINDS};
      ${derivedRows("new")}
    END;

    CREATE TRIGGER save_relations_ad AFTER DELETE ON saves BEGIN
      DELETE FROM save_relations WHERE save_id = old.id AND kind <> 'separate';
      DELETE FROM save_relations WHERE target = old.id AND kind = 'duplicate';
    END;
  `;
}

function currentTriggers(sqlite: Database.Database): boolean {
  const row = z
    .object({ sql: z.string().nullable() })
    .optional()
    .parse(
      sqlite
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'save_relations_ai'",
        )
        .get(),
    );
  return row?.sql?.includes(VERSION_MARK) ?? false;
}

/**
 * One row per relation a Save states about another Save or about something
 * several Saves share. The table is an index: what each row says is read from
 * a Save's own fields, from a Duplicates scan, or from the Library's
 * `duplicates/dismissed.json`, and it can be rebuilt from those at any time.
 *
 * - `mention`: the Save's text links to `target`, a Save id, with `pond://item/<id>`.
 * - `post`: the Save was split from the post `target`, `<source>:<sourceId>`.
 * - `quote`: the Save's post quotes the post `target`, `<source>:<id>`.
 * - `card`: the Save's post shows a link card for the URL `target`.
 * - `duplicate`: the last Duplicates scan paired the Save with `target`; `detail` is the relation.
 * - `separate`: Keep Separate was chosen for the Save and `target`; `detail` is the relation.
 *
 * Creates the table and its triggers, and fills it from every Save the first
 * time, or when the triggers change.
 */
export function ensureSaveRelations(sqlite: Database.Database): void {
  /** The same parser the editor and Details use, so a link counts here exactly when it counts there. */
  sqlite.function("pond_note_links", { deterministic: true }, (text) => {
    const markdown = z.string().safeParse(text);
    return JSON.stringify(
      markdown.success ? [...linkedSaveIds(markdown.data)] : [],
    );
  });
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS save_relations (
      kind TEXT NOT NULL,
      save_id TEXT NOT NULL,
      target TEXT NOT NULL,
      detail TEXT,
      PRIMARY KEY (kind, save_id, target)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS save_relations_target_idx ON save_relations(kind, target);
    CREATE INDEX IF NOT EXISTS save_relations_save_idx ON save_relations(save_id);
  `);
  if (currentTriggers(sqlite)) return;
  sqlite.transaction(() => {
    sqlite.exec(`
      DROP TRIGGER IF EXISTS save_relations_ai;
      DROP TRIGGER IF EXISTS save_relations_au;
      DROP TRIGGER IF EXISTS save_relations_ad;
      ${triggerSql()}
    `);
    rebuildSaveRelations(sqlite);
  })();
}

const CountSchema = z.object({ count: z.number() });

/** Rereads every relation a Save states from the `saves` table, leaving Duplicates rows alone. Returns the rows written. */
export function rebuildSaveRelations(sqlite: Database.Database): number {
  return sqlite.transaction(() => {
    sqlite.exec(
      `DELETE FROM save_relations WHERE kind IN ${DERIVED_KINDS};
      ${derivedRows("saves", "saves")}`,
    );
    return CountSchema.parse(
      sqlite
        .prepare(
          `SELECT COUNT(*) AS count FROM save_relations WHERE kind IN ${DERIVED_KINDS}`,
        )
        .get(),
    ).count;
  })();
}

/** Replaces the Keep Separate rows with what `dismissed.json` holds, which stays the record. */
export function syncSeparateRelations(
  sqlite: Database.Database,
  dismissals: ReadonlyArray<DuplicateDismissal>,
): void {
  const insert = sqlite.prepare(`${INSERT} VALUES ('separate', ?, ?, ?)`);
  sqlite.transaction(() => {
    sqlite.exec("DELETE FROM save_relations WHERE kind = 'separate'");
    for (const { ids, relation } of dismissals) {
      if (ids[0] === ids[1]) continue;
      const [left, right] = ids[0] < ids[1] ? ids : [ids[1], ids[0]];
      insert.run(left, right, relation);
    }
  })();
}

const SeparateRowSchema = z.object({
  save_id: z.string(),
  target: z.string(),
  detail: z.enum(DUPLICATE_RELATIONS).nullable().catch(null),
});

export function separateRelations(
  sqlite: Database.Database,
): Array<DuplicateDismissal> {
  return z
    .array(SeparateRowSchema)
    .parse(
      sqlite
        .prepare(
          "SELECT save_id, target, detail FROM save_relations WHERE kind = 'separate' ORDER BY save_id, target",
        )
        .all(),
    )
    .flatMap((row) =>
      row.detail
        ? [{ ids: [row.save_id, row.target], relation: row.detail }]
        : [],
    );
}

/**
 * Keeps the pairs a Duplicates scan found. A scan of some Saves replaces only
 * the pairs that touch them; a scan of the whole Library replaces them all.
 */
export function recordDuplicatePairs(
  sqlite: Database.Database,
  pairs: ReadonlyArray<Pick<DuplicatePair, "ids" | "relation">>,
  scope?: ReadonlySet<string>,
): void {
  const insert = sqlite.prepare(
    `INSERT OR REPLACE INTO save_relations (kind, save_id, target, detail) VALUES ('duplicate', ?, ?, ?)`,
  );
  sqlite.transaction(() => {
    if (scope) {
      const ids = JSON.stringify([...scope]);
      sqlite
        .prepare(
          `DELETE FROM save_relations WHERE kind = 'duplicate'
            AND (save_id IN (SELECT value FROM json_each(?)) OR target IN (SELECT value FROM json_each(?)))`,
        )
        .run(ids, ids);
    } else {
      sqlite.exec("DELETE FROM save_relations WHERE kind = 'duplicate'");
    }
    for (const { ids, relation } of pairs) {
      if (ids[0] === ids[1]) continue;
      const [left, right] = ids[0] < ids[1] ? ids : [ids[1], ids[0]];
      insert.run(left, right, relation);
    }
  })();
}
