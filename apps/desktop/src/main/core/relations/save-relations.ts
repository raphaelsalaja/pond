import { linkedSaveIds } from "@shared/library-links";
import type Database from "better-sqlite3";
import { z } from "zod";
import { DUPLICATE_RELATIONS } from "../../../shared/duplicate-contracts";
import type {
  DuplicateDismissal,
  DuplicatePair,
} from "../../../shared/duplicate-contracts";

/** Raised when what the triggers write changes, so an older index rebuilds once. */
const RELATIONS_VERSION = 2;
const VERSION_MARK = `pond relations v${RELATIONS_VERSION}`;

/** Every trigger name this table has used, so an upgrade drops the old ones. */
const TRIGGERS = [
  "save_relations_ai",
  "save_relations_au",
  "save_relations_au_text",
  "save_relations_ad",
];

/** Kinds read from a Save's own fields. */
const DERIVED_KINDS = "('mention', 'post', 'quote', 'card')";
/** Kinds the triggers write themselves; Note mentions need the app's parser, so they're queued instead. */
const CAPTURE_KINDS = "('post', 'quote', 'card')";

const INSERT =
  "INSERT OR IGNORE INTO save_relations (kind, save_id, target, detail)";

/** Text that might hold a `pond://item/` link; the app's parser decides which do. */
const mightLink = (row: string) => `${row}.description LIKE '%pond://item/%'`;

/**
 * Split, quote and link-card rows a Save states, read from `row`'s columns:
 * `new` in a trigger, or `saves` in a rebuild, which passes the table as
 * `table`. Only built-in SQL, so any SQLite that opens the index, an older
 * Pond or the `sqlite3` shell included, can still write Saves.
 */
function captureRows(row: string, table?: string): string {
  const from = table ? `FROM ${table}` : "";
  /** `json_extract` throws on malformed JSON, which would fail the write that fired the trigger. */
  const read = (column: string, path: string) =>
    `json_extract(CASE WHEN json_valid(${row}.${column}) THEN ${row}.${column} END, '${path}')`;
  const splitId = read("raw_slim", "$.split.sourceId");
  const quotedSource = read("raw_json", "$.capture.quoted.source");
  const quotedId = read("raw_json", "$.capture.quoted.id");
  const card = read("raw_json", "$.capture.card.url");
  return [
    `SELECT 'post', ${row}.id, ${row}.source || ':' || ${splitId}, NULL ${from}
      WHERE ${splitId} IS NOT NULL`,
    `SELECT 'quote', ${row}.id, ${quotedSource} || ':' || ${quotedId}, NULL ${from}
      WHERE typeof(${quotedSource}) = 'text' AND ${quotedId} IS NOT NULL`,
    `SELECT 'card', ${row}.id, ${card}, NULL ${from}
      WHERE typeof(${card}) = 'text' AND ${card} <> ''`,
  ]
    .map((select) => `${INSERT} ${select};`)
    .join("\n");
}

const QUEUE = "INSERT OR IGNORE INTO save_relations_dirty (save_id)";

function triggerSql(): string {
  return `
    CREATE TRIGGER save_relations_ai AFTER INSERT ON saves BEGIN
      -- ${VERSION_MARK}
      ${captureRows("new")}
      ${QUEUE} SELECT new.id WHERE ${mightLink("new")};
    END;

    CREATE TRIGGER save_relations_au
    AFTER UPDATE OF raw_json, raw_slim, source ON saves
    WHEN old.raw_json IS NOT new.raw_json
      OR old.raw_slim IS NOT new.raw_slim
      OR old.source IS NOT new.source
    BEGIN
      DELETE FROM save_relations WHERE save_id = old.id AND kind IN ${CAPTURE_KINDS};
      ${captureRows("new")}
    END;

    CREATE TRIGGER save_relations_au_text
    AFTER UPDATE OF description ON saves
    WHEN old.description IS NOT new.description
    BEGIN
      DELETE FROM save_relations WHERE save_id = old.id AND kind = 'mention';
      ${QUEUE} SELECT new.id WHERE ${mightLink("new")};
    END;

    CREATE TRIGGER save_relations_ad AFTER DELETE ON saves BEGIN
      DELETE FROM save_relations WHERE save_id = old.id AND kind <> 'separate';
      DELETE FROM save_relations WHERE target = old.id AND kind = 'duplicate';
      DELETE FROM save_relations_dirty WHERE save_id = old.id;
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
 * Triggers write the split, quote and card rows. A Save whose text changes is
 * queued in `save_relations_dirty`, and `drainSaveRelations` reads its links
 * before anything reads mentions.
 *
 * Creates the tables and triggers, fills them from every Save the first time
 * or when the triggers change, and drains what an older Pond or another tool
 * queued while this one was closed.
 */
export function ensureSaveRelations(sqlite: Database.Database): void {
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
    CREATE TABLE IF NOT EXISTS save_relations_dirty (save_id TEXT PRIMARY KEY) WITHOUT ROWID;
  `);
  if (currentTriggers(sqlite)) {
    drainSaveRelations(sqlite);
    return;
  }
  sqlite.transaction(() => {
    sqlite.exec(
      `${TRIGGERS.map((name) => `DROP TRIGGER IF EXISTS ${name};`).join("\n")}
      ${triggerSql()}`,
    );
    rebuildSaveRelations(sqlite);
  })();
}

const DirtyRowSchema = z.object({
  save_id: z.string(),
  description: z.string().nullable(),
});

/**
 * Rereads the Note links of every queued Save with the same parser the editor
 * uses, so a link counts here exactly when it counts there. Cheap when the
 * queue is empty, so readers call it first. Returns the Saves read.
 */
export function drainSaveRelations(sqlite: Database.Database): number {
  /** Checked first so a reader with nothing queued never takes the write lock. */
  if (!sqlite.prepare("SELECT 1 FROM save_relations_dirty LIMIT 1").get()) {
    return 0;
  }
  const queued = sqlite.prepare(
    `SELECT d.save_id, s.description FROM save_relations_dirty d
      LEFT JOIN saves s ON s.id = d.save_id`,
  );
  const clear = sqlite.prepare(
    "DELETE FROM save_relations WHERE save_id = ? AND kind = 'mention'",
  );
  const insert = sqlite.prepare(`${INSERT} VALUES ('mention', ?, ?, NULL)`);
  const done = sqlite.prepare(
    "DELETE FROM save_relations_dirty WHERE save_id = ?",
  );
  return sqlite.transaction(() => {
    const rows = z.array(DirtyRowSchema).parse(queued.all());
    for (const row of rows) {
      clear.run(row.save_id);
      for (const target of linkedSaveIds(row.description ?? "")) {
        if (target !== row.save_id) insert.run(row.save_id, target);
      }
      done.run(row.save_id);
    }
    return rows.length;
  })();
}

const CountSchema = z.object({ count: z.number() });

/** Rereads every relation a Save states from the `saves` table, leaving Duplicates rows alone. Returns the rows written. */
export function rebuildSaveRelations(sqlite: Database.Database): number {
  return sqlite.transaction(() => {
    sqlite.exec(
      `DELETE FROM save_relations WHERE kind IN ${DERIVED_KINDS};
      DELETE FROM save_relations_dirty;
      ${captureRows("saves", "saves")}
      ${QUEUE} SELECT id FROM saves WHERE ${mightLink("saves")};`,
    );
    drainSaveRelations(sqlite);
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
