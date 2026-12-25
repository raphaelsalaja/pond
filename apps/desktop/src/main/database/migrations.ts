import { LEGACY_IMPORT_PREFIXES } from "@pond/schema/import-origin";
import type Database from "better-sqlite3";
import { z } from "zod";
import { MEDIA_EXHAUSTED_SQL } from "./exhausted-media";
import { ensureTaskFrontier } from "./task-frontier";

const ColumnRowSchema = z.object({ name: z.string() });

export function migrateGlobal(sqlite: Database.Database): void {
  sqlite.exec(`
				CREATE TABLE IF NOT EXISTS settings (
					id TEXT PRIMARY KEY DEFAULT 'singleton',
					video_download TEXT NOT NULL DEFAULT '{"autoDownload":false,"maxHeight":1080,"maxFileSizeMb":500}',
					image_download TEXT,
					prefs TEXT,
					library_root TEXT,
					onboarded INTEGER NOT NULL DEFAULT 0,
					updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);
			`);
}

export function migratePond(sqlite: Database.Database): void {
  sqlite.exec(`
				CREATE TABLE IF NOT EXISTS saves (
					id TEXT PRIMARY KEY,
					source TEXT NOT NULL,
					source_id TEXT NOT NULL,
					account_id TEXT,
					imported_from TEXT,
					url TEXT NOT NULL,
					title TEXT,
					description TEXT,
					author TEXT,
					lang TEXT,
					site_name TEXT,
					published_at INTEGER,
					notes TEXT,
					media_url TEXT,
					media_type TEXT,
					raw_json TEXT,
					raw_slim TEXT,
					tags TEXT NOT NULL DEFAULT '[]',
					list_kinds TEXT NOT NULL DEFAULT '[]',
					files TEXT NOT NULL DEFAULT '[]',
					cover_index INTEGER NOT NULL DEFAULT 0,
					width INTEGER,
					height INTEGER,
					file_size INTEGER,
					container TEXT,
					video_codec TEXT,
					audio_codec TEXT,
					bitrate INTEGER,
					color_space TEXT,
					camera_make TEXT,
					camera_model TEXT,
					lens_model TEXT,
					focal_length REAL,
					aperture REAL,
					exposure_time TEXT,
					iso INTEGER,
					taken_at INTEGER,
					metadata_version INTEGER,
					phash TEXT,
					blurhash TEXT,
					embedding TEXT,
					embedding_model TEXT,
					embedding_input TEXT,
					caption TEXT,
					caption_model TEXT,
					ocr_text TEXT,
					ocr_model TEXT,
					transcript TEXT,
					transcript_model TEXT,
					clip_embedding TEXT,
					clip_model TEXT,
					aesthetic TEXT,
					aesthetic_model TEXT,
					sensitive_score REAL,
					sensitive_model TEXT,
					auto_title_model TEXT,
					suggested_tags TEXT,
					suggested_tags_model TEXT,
					rating INTEGER,
					favorite INTEGER NOT NULL DEFAULT 0,
					inbox_state TEXT,
					inbox_until INTEGER,
					rotate INTEGER NOT NULL DEFAULT 0,
					flip_x INTEGER NOT NULL DEFAULT 0,
					flip_y INTEGER NOT NULL DEFAULT 0,
					crop TEXT,
					dominant_colors TEXT NOT NULL DEFAULT '[]',
					primary_color TEXT,
					font_activated INTEGER NOT NULL DEFAULT 0,
					status TEXT NOT NULL DEFAULT 'ingesting',
					ingest_started_at INTEGER,
					ingest_completed_at INTEGER,
					deleted_at INTEGER,
					edited_at INTEGER,
					saved_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					UNIQUE(source, source_id)
				);

				CREATE INDEX IF NOT EXISTS saves_saved_at_id_idx
					ON saves(saved_at DESC, id DESC);
				CREATE INDEX IF NOT EXISTS saves_source_idx ON saves(source);
				CREATE INDEX IF NOT EXISTS saves_size_idx ON saves(file_size);
				CREATE INDEX IF NOT EXISTS saves_dims_idx ON saves(width, height);
				CREATE INDEX IF NOT EXISTS saves_deleted_idx ON saves(deleted_at);
				CREATE INDEX IF NOT EXISTS saves_status_idx ON saves(status);

				CREATE TABLE IF NOT EXISTS deleted_source_ids (
					source TEXT NOT NULL,
					source_id TEXT NOT NULL,
					incomplete INTEGER NOT NULL DEFAULT 0,
					PRIMARY KEY (source, source_id)
				);

				CREATE TABLE IF NOT EXISTS queue_generations (
					id TEXT PRIMARY KEY,
					kind TEXT NOT NULL,
					status TEXT NOT NULL DEFAULT 'active',
					source TEXT,
					scope TEXT,
					cancellation_fence INTEGER NOT NULL DEFAULT 0,
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					completed_at INTEGER
				);
				CREATE INDEX IF NOT EXISTS queue_generations_status_created_idx
					ON queue_generations(status, created_at);
				CREATE INDEX IF NOT EXISTS queue_generations_source_status_idx
					ON queue_generations(source, status);

				CREATE TABLE IF NOT EXISTS source_gates (
					source TEXT PRIMARY KEY,
					state TEXT NOT NULL DEFAULT 'closed',
					reason TEXT,
					retry_at INTEGER,
					probe_lease_token TEXT,
					probe_lease_expires_at INTEGER,
					failure_count INTEGER NOT NULL DEFAULT 0,
					failure_window_started_at INTEGER,
					version INTEGER NOT NULL DEFAULT 0,
					updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);

				CREATE TABLE IF NOT EXISTS source_request_ledger (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					source TEXT NOT NULL,
					requested_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					permits INTEGER NOT NULL DEFAULT 1,
					task_id TEXT,
					generation_id TEXT REFERENCES queue_generations(id) ON DELETE SET NULL
				);
				CREATE INDEX IF NOT EXISTS source_request_ledger_source_requested_idx
					ON source_request_ledger(source, requested_at);
				CREATE INDEX IF NOT EXISTS source_request_ledger_generation_idx
					ON source_request_ledger(generation_id);

				CREATE TABLE IF NOT EXISTS queue_metadata (
					key TEXT PRIMARY KEY,
					value TEXT NOT NULL,
					updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);

				CREATE TABLE IF NOT EXISTS tasks (
					id TEXT PRIMARY KEY,
					save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
					source TEXT NOT NULL,
					op TEXT NOT NULL,
					status TEXT NOT NULL DEFAULT 'pending',
					attempts INTEGER NOT NULL DEFAULT 0,
					max_attempts INTEGER NOT NULL DEFAULT 5,
					generation_id TEXT REFERENCES queue_generations(id) ON DELETE SET NULL,
					cancellation_fence INTEGER NOT NULL DEFAULT 0,
					deferred_reason TEXT,
					lease_owner TEXT,
					lease_token TEXT,
					lease_expires_at INTEGER,
					heartbeat_at INTEGER,
					started_at INTEGER,
					failed_at INTEGER,
					completed_at INTEGER,
					next_run_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					last_error TEXT,
					payload TEXT,
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					UNIQUE(save_id, op)
				);
				CREATE INDEX IF NOT EXISTS tasks_next_run_idx ON tasks(status, next_run_at);
				CREATE INDEX IF NOT EXISTS tasks_save_status_idx ON tasks(save_id, status);

				CREATE TABLE IF NOT EXISTS tags (
					id TEXT PRIMARY KEY,
					name TEXT NOT NULL UNIQUE,
					description TEXT,
					starred INTEGER NOT NULL DEFAULT 0,
					archived INTEGER NOT NULL DEFAULT 0,
					last_used_at INTEGER,
					usage_count INTEGER NOT NULL DEFAULT 0,
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);
				-- Case-insensitive name lookups (rename/merge collision checks).
				CREATE INDEX IF NOT EXISTS tags_name_lower_idx ON tags(lower(name));

				CREATE TABLE IF NOT EXISTS tag_groups (
					id TEXT PRIMARY KEY,
					name TEXT NOT NULL UNIQUE,
					description TEXT,
					color TEXT,
					sort_order INTEGER NOT NULL DEFAULT 0,
					collapsed INTEGER NOT NULL DEFAULT 0,
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);

				CREATE TABLE IF NOT EXISTS tag_group_members (
					tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
					group_id TEXT NOT NULL REFERENCES tag_groups(id) ON DELETE CASCADE,
					sort_order INTEGER NOT NULL DEFAULT 0,
					PRIMARY KEY (tag_id, group_id)
				);
				CREATE INDEX IF NOT EXISTS tag_group_members_tag_idx ON tag_group_members(tag_id);
				CREATE INDEX IF NOT EXISTS tag_group_members_group_idx ON tag_group_members(group_id);

				CREATE TABLE IF NOT EXISTS folders (
					id TEXT PRIMARY KEY,
					parent_id TEXT,
					name TEXT NOT NULL,
					color TEXT,
					sort_order INTEGER NOT NULL DEFAULT 0,
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);
				CREATE INDEX IF NOT EXISTS folders_parent_idx ON folders(parent_id, sort_order);

				CREATE TABLE IF NOT EXISTS folder_metadata (
					folder_id TEXT PRIMARY KEY REFERENCES folders(id) ON DELETE CASCADE,
					description TEXT,
					external_link TEXT
				);

				CREATE TABLE IF NOT EXISTS save_folders (
					save_id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
					folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
					PRIMARY KEY (save_id, folder_id)
				);
				CREATE INDEX IF NOT EXISTS save_folders_save_idx ON save_folders(save_id);
				CREATE INDEX IF NOT EXISTS save_folders_folder_idx ON save_folders(folder_id);

				CREATE TABLE IF NOT EXISTS agent_chats (
					id TEXT PRIMARY KEY,
					title TEXT,
					canonical_transcript TEXT,
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);

				CREATE TABLE IF NOT EXISTS agent_messages (
					id TEXT PRIMARY KEY,
					chat_id TEXT NOT NULL REFERENCES agent_chats(id) ON DELETE CASCADE,
					role TEXT NOT NULL,
					content TEXT NOT NULL,
					metadata TEXT,
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);
				CREATE INDEX IF NOT EXISTS agent_messages_chat_idx ON agent_messages(chat_id, created_at);

				CREATE TABLE IF NOT EXISTS agent_chat_fish (
					chat_id TEXT PRIMARY KEY REFERENCES agent_chats(id) ON DELETE CASCADE,
					fish_id TEXT NOT NULL
				);
				CREATE INDEX IF NOT EXISTS agent_chat_fish_fish_idx ON agent_chat_fish(fish_id);

				CREATE TABLE IF NOT EXISTS saved_views (
					id TEXT PRIMARY KEY,
					name TEXT NOT NULL,
					kind TEXT NOT NULL DEFAULT 'saved_view',
					parent_id TEXT,
					question TEXT,
					query TEXT NOT NULL DEFAULT '{"kind":"and","clauses":[]}',
					sort_key TEXT NOT NULL DEFAULT 'savedAt',
					sort_dir TEXT NOT NULL DEFAULT 'desc',
					layout TEXT,
					sort_order INTEGER NOT NULL DEFAULT 0,
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);

				CREATE TABLE IF NOT EXISTS sync_actions (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					batch_id TEXT,
					model_name TEXT NOT NULL,
					model_id TEXT NOT NULL,
					action TEXT NOT NULL,
					data TEXT,
					prev_data TEXT,
					actor TEXT NOT NULL,
					actor_reason TEXT,
					created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);
				CREATE INDEX IF NOT EXISTS sync_actions_model_idx ON sync_actions(model_name, model_id, id);
				CREATE INDEX IF NOT EXISTS sync_actions_actor_idx ON sync_actions(actor, id);
				CREATE INDEX IF NOT EXISTS sync_actions_batch_idx ON sync_actions(batch_id);

				CREATE TABLE IF NOT EXISTS library_scan (
					item_id TEXT PRIMARY KEY,
					mtime_ms INTEGER NOT NULL,
					ctime_ms INTEGER,
					size INTEGER,
					sha256 TEXT,
					scanned_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
				);

				CREATE TABLE IF NOT EXISTS pipeline_events (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					ts INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
					kind TEXT NOT NULL,
					save_id TEXT,
					source TEXT,
					account_id TEXT,
					op TEXT,
					outcome TEXT NOT NULL,
					duration_ms INTEGER,
					attempts INTEGER,
					error_name TEXT,
					error_message TEXT,
					trigger TEXT,
					payload TEXT NOT NULL
				);
				CREATE INDEX IF NOT EXISTS pipeline_events_ts_idx ON pipeline_events(ts);
				CREATE INDEX IF NOT EXISTS pipeline_events_save_idx ON pipeline_events(save_id, ts);
				CREATE INDEX IF NOT EXISTS pipeline_events_kind_outcome_idx ON pipeline_events(kind, outcome, ts);
				CREATE INDEX IF NOT EXISTS pipeline_events_kind_ts_idx ON pipeline_events(kind, ts);
				CREATE INDEX IF NOT EXISTS pipeline_events_source_op_idx ON pipeline_events(source, op);
			`);

  sqlite.exec(`
				CREATE INDEX IF NOT EXISTS tasks_source_op_idx
					ON tasks(source, op, status, next_run_at);
				CREATE INDEX IF NOT EXISTS tasks_generation_idx
					ON tasks(generation_id, status);
				CREATE INDEX IF NOT EXISTS tasks_lease_recovery_idx
					ON tasks(status, lease_expires_at);
				-- tasks_save_status_idx covers save_id lookups and lets per-Save status checks seek instead of scan.
				DROP INDEX IF EXISTS tasks_save_idx;
				CREATE INDEX IF NOT EXISTS tasks_claim_idx
					ON tasks(source, op, next_run_at, created_at)
					WHERE status IN ('pending', 'deferred');
				CREATE INDEX IF NOT EXISTS tasks_running_lease_idx
					ON tasks(lease_expires_at)
					WHERE status = 'running';
				CREATE INDEX IF NOT EXISTS saves_account_idx ON saves(account_id);
				CREATE INDEX IF NOT EXISTS saves_has_embedding_idx
					ON saves(id) WHERE embedding IS NOT NULL;
				CREATE INDEX IF NOT EXISTS saves_has_clip_embedding_idx
					ON saves(id) WHERE clip_embedding IS NOT NULL;
				-- Only fonts still to check, so opening a Library never walks every Save for them.
				CREATE INDEX IF NOT EXISTS saves_font_pending_idx
					ON saves(id) WHERE media_type = 'font' AND COALESCE(font_activated, 0) = 0;
				CREATE INDEX IF NOT EXISTS saves_split_post_idx
					ON saves(source, json_extract(raw_slim, '$.split.sourceId'))
					WHERE json_extract(raw_slim, '$.split.sourceId') IS NOT NULL;
			`);

  ensureImportedFrom(sqlite);
  ensureDeletedSourceIncomplete(sqlite);
  ensureLibraryScanFingerprint(sqlite);
  ensureFavorite(sqlite);
  ensureInboxColumns(sqlite);
  ensureEditedAt(sqlite);
  ensureEmbeddingInput(sqlite);
  ensureLiveSaveIndexes(sqlite);
  ensureTaskFrontier(sqlite);
  ensureSavesFts(sqlite);
}

/**
 * `saves` rows hold raw JSON and two embeddings as text ahead of `status`, `deleted_at` and `saved_at`,
 * so a count read from the table walks every row's overflow pages. Leading with the columns every
 * Library query matches by equality lets live-Save counts and the default page order read only
 * this narrow index. Account counts get their own, and so do Notes, which are few but told apart
 * by `media_type` and `files`: its condition must match the one `noteSaveWhere` starts with.
 *
 * Library Health keeps asking for Saves with media it gave up on, which only the Capture records.
 * Without statistics the planner breaks a tie by taking the newer index, so
 * `saves_media_exhausted_idx` has to come after `saves_live_idx`.
 */
function ensureLiveSaveIndexes(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS saves_live_idx
      ON saves(status, deleted_at, saved_at, id, inbox_state, tags);
    CREATE INDEX IF NOT EXISTS saves_live_account_idx
      ON saves(deleted_at, source, account_id);
    CREATE INDEX IF NOT EXISTS saves_note_idx
      ON saves(status, deleted_at, saved_at, id)
      WHERE lower(coalesce(media_type, '')) = 'text';
    CREATE INDEX IF NOT EXISTS saves_media_exhausted_idx
      ON saves(status, deleted_at, id)
      WHERE ${MEDIA_EXHAUSTED_SQL};
  `);
}

function savesColumns(sqlite: Database.Database): Array<string> {
  return sqlite
    .prepare("PRAGMA table_info(saves)")
    .all()
    .map((row) => ColumnRowSchema.parse(row).name);
}

/** Tombstones written before the flag existed stay complete, so they keep barring every fetch. */
function ensureDeletedSourceIncomplete(sqlite: Database.Database): void {
  const columns = sqlite
    .prepare("PRAGMA table_info(deleted_source_ids)")
    .all()
    .map((row) => ColumnRowSchema.parse(row).name);
  if (columns.includes("incomplete")) return;
  sqlite.exec(
    "ALTER TABLE deleted_source_ids ADD COLUMN incomplete INTEGER NOT NULL DEFAULT 0",
  );
}

/** Older stamps have no hash, so the next scan reads every record once and fills it in. */
function ensureLibraryScanFingerprint(sqlite: Database.Database): void {
  const columns = new Set(
    sqlite
      .prepare("PRAGMA table_info(library_scan)")
      .all()
      .map((row) => ColumnRowSchema.parse(row).name),
  );
  sqlite.transaction(() => {
    if (!columns.has("ctime_ms")) {
      sqlite.exec("ALTER TABLE library_scan ADD COLUMN ctime_ms INTEGER");
    }
    if (!columns.has("size")) {
      sqlite.exec("ALTER TABLE library_scan ADD COLUMN size INTEGER");
    }
    if (!columns.has("sha256")) {
      sqlite.exec("ALTER TABLE library_scan ADD COLUMN sha256 TEXT");
    }
  })();
}

function ensureEditedAt(sqlite: Database.Database): void {
  if (savesColumns(sqlite).includes("edited_at")) return;
  sqlite.exec("ALTER TABLE saves ADD COLUMN edited_at INTEGER");
}

/** Older vectors have no recorded input, so each Save is embedded once more and its input recorded. */
function ensureEmbeddingInput(sqlite: Database.Database): void {
  if (savesColumns(sqlite).includes("embedding_input")) return;
  sqlite.exec("ALTER TABLE saves ADD COLUMN embedding_input TEXT");
}

function ensureFavorite(sqlite: Database.Database): void {
  if (savesColumns(sqlite).includes("favorite")) return;
  sqlite.exec(
    "ALTER TABLE saves ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0",
  );
}

/** Existing Saves keep a null state, so opening an older index never fills the Inbox. */
function ensureInboxColumns(sqlite: Database.Database): void {
  const columns = savesColumns(sqlite);
  sqlite.transaction(() => {
    if (!columns.includes("inbox_state")) {
      sqlite.exec("ALTER TABLE saves ADD COLUMN inbox_state TEXT");
    }
    if (!columns.includes("inbox_until")) {
      sqlite.exec("ALTER TABLE saves ADD COLUMN inbox_until INTEGER");
    }
    sqlite.exec(
      "CREATE INDEX IF NOT EXISTS saves_inbox_idx ON saves(inbox_state, inbox_until)",
    );
  })();
}

/** `CREATE TABLE IF NOT EXISTS` leaves existing indexes without the column, so add it and fill it from legacy source id prefixes. */
function ensureImportedFrom(sqlite: Database.Database): void {
  if (savesColumns(sqlite).includes("imported_from")) return;
  sqlite.transaction(() => {
    sqlite.exec("ALTER TABLE saves ADD COLUMN imported_from TEXT");
    const backfill = sqlite.prepare(`
			UPDATE saves SET imported_from = ?
			WHERE source = 'local'
				AND imported_from IS NULL
				AND substr(source_id, 1, length(?)) = ?
		`);
    for (const [prefix, origin] of LEGACY_IMPORT_PREFIXES) {
      backfill.run(origin, prefix, prefix);
    }
  })();
}

const FTS_COLUMNS =
  "id, title, description, author, tag_names, caption, ocr_text, transcript, notes, url, document_text";
const ftsValues = (row: "new" | "saves") => {
  const col = (name: string) => `${row}.${name}`;
  return `${col("id")}, ${col("title")}, ${col("description")}, ${col("author")},
    COALESCE(replace(replace(replace(${col("tags")}, '[', ''), ']', ''), '"', ''), ''),
    ${col("caption")}, ${col("ocr_text")}, ${col("transcript")}, ${col("notes")}, ${col("url")},
    (SELECT body FROM save_document_text WHERE save_id = ${col("id")})`;
};

/** Rewrites one Save's search row from its current Save and document text. */
const refreshFtsRow = (saveId: string) => `
    DELETE FROM saves_fts WHERE rowid = (SELECT rowid FROM saves WHERE id = ${saveId});
    INSERT INTO saves_fts(rowid, ${FTS_COLUMNS})
      SELECT saves.rowid, ${ftsValues("saves")} FROM saves WHERE saves.id = ${saveId};`;

/**
 * Each search row shares its Save's rowid. `id` is UNINDEXED, so deleting by it scanned every
 * search row on each text edit or delete; deleting by rowid is a single lookup. The `id`
 * check keeps a mismatched row from being removed if the two ever drift.
 *
 * Document text lives in its own table, so the Save rows the app reads stay small, and its
 * triggers rewrite the Save's search row whenever text is extracted again or dropped.
 */
const FTS_TRIGGERS = `
  CREATE TRIGGER saves_ai AFTER INSERT ON saves BEGIN
    INSERT INTO saves_fts(rowid, ${FTS_COLUMNS}) VALUES (new.rowid, ${ftsValues("new")});
  END;

  CREATE TRIGGER saves_ad AFTER DELETE ON saves BEGIN
    DELETE FROM saves_fts WHERE rowid = old.rowid AND id = old.id;
    DELETE FROM save_document_text WHERE save_id = old.id;
  END;

  CREATE TRIGGER saves_au
  AFTER UPDATE OF title, description, author, tags, caption, ocr_text, transcript, notes, url
  ON saves BEGIN
    DELETE FROM saves_fts WHERE rowid = old.rowid AND id = old.id;
    INSERT INTO saves_fts(rowid, ${FTS_COLUMNS}) VALUES (new.rowid, ${ftsValues("new")});
  END;

  CREATE TRIGGER save_document_text_ai AFTER INSERT ON save_document_text BEGIN
    ${refreshFtsRow("new.save_id")}
  END;

  CREATE TRIGGER save_document_text_au
  AFTER UPDATE OF body ON save_document_text WHEN old.body IS NOT new.body BEGIN
    ${refreshFtsRow("new.save_id")}
  END;

  CREATE TRIGGER save_document_text_ad AFTER DELETE ON save_document_text BEGIN
    ${refreshFtsRow("old.save_id")}
  END;
`;

const TriggerSqlSchema = z.object({ sql: z.string() });

/**
 * Text extracted from a Save's documents (PDFs today). It is derived from the files in the
 * Library, so a rebuilt index starts empty and the document text worker extracts it again.
 */
function ensureDocumentText(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS save_document_text (
      save_id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      version INTEGER NOT NULL,
      status TEXT NOT NULL,
      body TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      updated_at INTEGER NOT NULL
    );
  `);
}

function ensureSavesFts(sqlite: Database.Database): void {
  ensureDocumentText(sqlite);
  const trigger = TriggerSqlSchema.optional().parse(
    sqlite
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'saves_ad'",
      )
      .get(),
  );
  if (trigger?.sql.includes("save_document_text")) return;
  /**
   * Older indexes gave search rows their own rowids or had no document text column, so the
   * search table is rebuilt once to match.
   */
  sqlite.transaction(() => {
    sqlite.exec(`
      DROP TRIGGER IF EXISTS saves_ai;
      DROP TRIGGER IF EXISTS saves_ad;
      DROP TRIGGER IF EXISTS saves_au;
      DROP TRIGGER IF EXISTS save_document_text_ai;
      DROP TRIGGER IF EXISTS save_document_text_au;
      DROP TRIGGER IF EXISTS save_document_text_ad;
      DROP TABLE IF EXISTS saves_fts;
      CREATE VIRTUAL TABLE saves_fts USING fts5(
        id UNINDEXED,
        title,
        description,
        author,
        tag_names,
        caption,
        ocr_text,
        transcript,
        notes,
        url,
        document_text,
        tokenize = 'porter unicode61'
      );
      INSERT INTO saves_fts(rowid, ${FTS_COLUMNS}) SELECT saves.rowid, ${ftsValues("saves")} FROM saves;
      ${FTS_TRIGGERS}
    `);
  })();
}
