import { saves } from "@pond/schema/db";
import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { LOCKED_NOTE_KIND } from "../../shared/locked-note";
import { NOTE_EXCLUDED_SOURCES } from "../../shared/note-saves";
import { AUXILIARY_KINDS } from "../../shared/save-file-names";

const AUXILIARY = JSON.stringify([...AUXILIARY_KINDS]);
const EXCLUDED = JSON.stringify(NOTE_EXCLUDED_SOURCES);

/** The SQL twin of `isNoteSaveRow`, for the Notes list and its count. */
export function noteSaveWhere(): SQL {
  const content = sql`(select value from json_each(${saves.files}) where coalesce(json_extract(value, '$.kind'), '') not in (select value from json_each(${AUXILIARY})))`;
  return sql`(lower(coalesce(${saves.mediaType}, '')) = 'text'
    and ${saves.source} not in (select value from json_each(${EXCLUDED}))
    and (
      exists (select 1 from ${content} as note_file where lower(json_extract(note_file.value, '$.path')) like '%.md' or lower(json_extract(note_file.value, '$.path')) like '%.markdown' or json_extract(note_file.value, '$.kind') = ${LOCKED_NOTE_KIND})
      or (${saves.source} = 'local' and not exists (select 1 from ${content} as note_file))
    ))`;
}

/** Saves whose Note is locked: its text is sealed and must never be read into search, memory or exports. */
export function lockedNoteWhere(): SQL {
  return sql`exists (select 1 from json_each(${saves.files}) as locked_file where json_extract(locked_file.value, '$.kind') = ${LOCKED_NOTE_KIND})`;
}
