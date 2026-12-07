import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { eventTables, libraryTables } from "../database/tables";
import { initializePondSchema } from "../db";
import { pickOlderSave } from "./rediscover";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-06-01T12:00:00Z");

interface Row {
  id: string;
  ageDays?: number;
  status?: string;
  trashed?: boolean;
  inbox?: string;
  tags?: Array<string>;
  listKinds?: Array<string>;
  notes?: string;
  rating?: number;
  favorite?: boolean;
  mediaType?: string;
  sensitive?: number;
  folder?: boolean;
}

const opened: Array<Database.Database> = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

function library(rows: ReadonlyArray<Row>) {
  const raw = new Database(":memory:");
  opened.push(raw);
  initializePondSchema(raw, () => false);
  raw.prepare("insert into folders(id, name) values('folder', 'Folder')").run();
  const insert = raw.prepare(
    `insert into saves(id, source, source_id, url, status, saved_at, deleted_at, inbox_state,
      tags, list_kinds, notes, rating, favorite, media_type, sensitive_score)
     values(?, 'local', ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const member = raw.prepare(
    "insert into save_folders(save_id, folder_id) values(?, 'folder')",
  );
  raw.transaction(() => {
    for (const row of rows) {
      insert.run(
        row.id,
        row.id,
        row.status ?? "complete",
        NOW - (row.ageDays ?? 90) * DAY,
        row.trashed ? NOW : null,
        row.inbox ?? null,
        JSON.stringify(row.tags ?? []),
        JSON.stringify(row.listKinds ?? []),
        row.notes ?? null,
        row.rating ?? null,
        row.favorite ? 1 : 0,
        row.mediaType ?? "link",
        row.sensitive ?? null,
      );
      if (row.folder) member.run(row.id);
    }
  })();
  return Object.assign(
    drizzle(raw, { schema: { ...libraryTables, ...eventTables } }),
    { $raw: raw },
  );
}

/** A fixed sequence, so a pick that depends on chance is the same on every run. */
function seeded(seed = 1) {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

function pick(
  db: ReturnType<typeof library>,
  options: Partial<Parameters<typeof pickOlderSave>[1]> = {},
) {
  return pickOlderSave(db, {
    recentIds: [],
    hideSensitive: false,
    now: NOW,
    random: seeded(),
    ...options,
  });
}

describe.skipIf(!nativeAvailable())("pickOlderSave", () => {
  it.each<[string, Omit<Row, "id">]>([
    ["saved in the last 30 days", { ageDays: 29 }],
    ["in Trash", { trashed: true }],
    ["still downloading", { status: "ingesting" }],
    ["failed", { status: "failed" }],
    ["waiting in the Inbox", { inbox: "review" }],
    ["snoozed in the Inbox", { inbox: "snoozed" }],
  ])("never picks a Save that is %s", (_, row) => {
    const db = library([{ id: "only", ...row }]);
    expect(pick(db)).toBeNull();
    expect(pick(db, { recentIds: ["only"] })).toBeNull();
  });

  it("picks older Saves that never reached the Inbox or were processed", () => {
    expect(pick(library([{ id: "filed" }]))).toBe("filed");
    expect(pick(library([{ id: "done", inbox: "processed" }]))).toBe("done");
  });

  it("leaves out Saves whose thumbnails are blurred", () => {
    const db = library([{ id: "sensitive", sensitive: 0.9 }]);
    expect(pick(db, { hideSensitive: true })).toBeNull();
    expect(pick(db)).toBe("sensitive");
  });

  it("shows every Save once, then starts again from the one shown longest ago", () => {
    const ids = Array.from({ length: 450 }, (_, index) => `save-${index}`);
    const db = library(ids.map((id) => ({ id })));
    const random = seeded();
    const shown: Array<string> = [];
    for (const _ of ids) {
      const id = pick(db, { recentIds: shown, random });
      if (id) shown.push(id);
    }
    expect(new Set(shown)).toEqual(new Set(ids));
    expect(pick(db, { recentIds: shown, random })).toBe(shown[0]);
  });

  it.each<[string, Omit<Row, "id">]>([
    ["a Folder", { folder: true }],
    ["a tag", { tags: ["poster"] }],
    ["notes", { notes: "For the kitchen" }],
    ["a rating", { rating: 4 }],
    ["a favorite", { favorite: true }],
    ["both list kinds", { listKinds: ["liked", "saved"] }],
    ["an image", { mediaType: "image" }],
  ])("favors a Save with %s", (_, row) => {
    const db = library([{ id: "plain" }, { id: "favored", ...row }]);
    const random = seeded();
    let favored = 0;
    for (let turn = 0; turn < 300; turn++) {
      if (pick(db, { random }) === "favored") favored++;
    }
    expect(favored).toBeGreaterThan(170);
    expect(favored).toBeLessThan(300);
  });

  it("leaves the Library unchanged", () => {
    const db = library([{ id: "old", tags: ["poster"] }]);
    const rows = () => db.$raw.prepare("select * from saves").all();
    const before = rows();
    pick(db);
    expect(rows()).toEqual(before);
  });
});
