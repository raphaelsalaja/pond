import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { embeddingDimensions } from "../../shared/embeddings";
import type { LibraryQueryRequest } from "../../shared/library-query";
import { eventTables, libraryTables } from "../database/tables";
import { initializePondSchema } from "../db";
import type { Db } from "../db";
import type { QueryEmbeddings } from "./query-embeddings";
import { isRelatedSearch, queryRelatedIds } from "./related-search";
import { upsertVec } from "./vec-index";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron || process.env.POND_REQUIRE_NATIVE === "1") {
      throw error;
    }
    return false;
  }
}

/** A unit vector this cosine distance from `QUERY`. */
function at(distance: number): Array<number> {
  const cosine = 1 - distance;
  return Array.from({ length: embeddingDimensions() }, (_, index) =>
    index === 0 ? cosine : index === 1 ? Math.sqrt(1 - cosine ** 2) : 0,
  );
}

const QUERY = at(0);
const TEXT = { model: "text-model", vector: QUERY };
const MEDIA = { model: "media-model", vector: QUERY };
const ALL = { combinator: "and" as const, rules: [] };

interface Fixture {
  title?: string;
  text?: number;
  media?: number;
  model?: string;
  mediaModel?: string;
  deleted?: boolean;
  locked?: boolean;
  folder?: boolean;
  savedAt?: number;
}

function request(patch: Partial<LibraryQueryRequest>): LibraryQueryRequest {
  return { query: ALL, ...patch };
}

describe("searches that can add related Saves", () => {
  it("needs plain words over every field", () => {
    expect(isRelatedSearch(request({ keywords: "warm kitchen" }))).toBe(true);
    expect(isRelatedSearch(request({}))).toBe(false);
    expect(isRelatedSearch(request({ keywords: '"warm kitchen"' }))).toBe(
      false,
    );
    expect(
      isRelatedSearch(
        request({ keywords: "warm kitchen", keywordScopes: ["title"] }),
      ),
    ).toBe(false);
  });
});

describe.skipIf(!nativeAvailable())("related Saves", () => {
  let sqlite: Database.Database;
  let db: Db;

  beforeEach(() => {
    sqlite = new Database(":memory:");
    expect(initializePondSchema(sqlite)).toBe(true);
    db = Object.assign(
      drizzle(sqlite, { schema: { ...libraryTables, ...eventTables } }),
      { $raw: sqlite },
    );
    sqlite.exec("insert into folders(id,name) values ('home','Home')");
  });

  afterEach(() => {
    sqlite.close();
  });

  function add(id: string, save: Fixture) {
    const text = save.text === undefined ? null : at(save.text);
    const media = save.media === undefined ? null : at(save.media);
    sqlite
      .prepare(
        "insert into saves(id,source,source_id,url,title,saved_at,status,deleted_at,files,embedding,embedding_model,clip_embedding,clip_model) values (?,'local',?,'pond:test',?,?,'complete',?,?,?,?,?,?)",
      )
      .run(
        id,
        id,
        save.title ?? "Untitled",
        save.savedAt ?? 0,
        save.deleted ? 1 : null,
        save.locked ? '[{"path":"note.md","kind":"locked_note"}]' : "[]",
        text && JSON.stringify(text),
        text && (save.model ?? TEXT.model),
        media && JSON.stringify(media),
        media && (save.mediaModel ?? MEDIA.model),
      );
    if (text) upsertVec(sqlite, "text", id, text);
    if (media) upsertVec(sqlite, "clip", id, media);
    if (save.folder) {
      sqlite
        .prepare(
          "insert into save_folders(save_id,folder_id) values (?,'home')",
        )
        .run(id);
    }
  }

  function related(
    patch: Partial<LibraryQueryRequest> = {},
    search: QueryEmbeddings = { text: TEXT, media: MEDIA },
  ) {
    return queryRelatedIds(
      db,
      { query: ALL, keywords: "warm kitchen", ...patch },
      search,
    );
  }

  it("lists the closest first, whatever the chosen sort", () => {
    add("near", { text: 0.7, savedAt: 1 });
    add("nearest", { text: 0.6, savedAt: 2 });
    add("edge", { text: 1, savedAt: 3 });
    const order = ["nearest", "near", "edge"];
    expect(related()).toEqual(order);
    expect(related({ sortKey: "savedAt", sortDir: "asc" })).toEqual(order);
  });

  it("leaves out what the words already find", () => {
    add("word", { title: "A warm kitchen", text: 0.5 });
    add("one-word", { title: "Warm light", text: 0.6 });
    expect(related()).toEqual(["one-word"]);
  });

  it("drops weak matches", () => {
    add("close", { text: 0.9 });
    add("weak", { text: 1.1 });
    expect(related()).toEqual(["close"]);
  });

  it("finds a picture by what it shows", () => {
    add("photo", { text: 1.3, media: 0.8 });
    add("unnamed", { media: 0.7 });
    add("unlike", { media: 1.2 });
    expect(related()).toEqual(["unnamed", "photo"]);
  });

  it("puts a Save first when both its words and its picture are close", () => {
    add("words", { text: 0.5 });
    add("picture", { media: 0.7 });
    add("both", { text: 0.6, media: 0.8 });
    expect(related()).toEqual(["both", "picture", "words"]);
  });

  it("searches only the indexes that are on", () => {
    add("words", { text: 0.5 });
    add("picture", { media: 0.7 });
    expect(related({}, { text: TEXT })).toEqual(["words"]);
    expect(related({}, { media: MEDIA })).toEqual(["picture"]);
    expect(related({}, {})).toEqual([]);
  });

  it("keeps pictures to the words, folder and Trash being searched", () => {
    add("word", { title: "A warm kitchen", media: 0.5 });
    add("inside", { media: 0.7, folder: true });
    add("outside", { media: 0.6 });
    add("trashed", { media: 0.5, deleted: true });
    add("older", { media: 0.5, mediaModel: "older-model" });
    expect(related()).toEqual(["outside", "inside"]);
    expect(related({ scope: { folderIds: ["home"] } })).toEqual(["inside"]);
    expect(related({ scope: { deletedOnly: true } })).toEqual(["trashed"]);
  });

  it("keeps to the folder, filter and Trash being searched", () => {
    add("inside", { text: 0.6, folder: true });
    add("outside", { text: 0.5 });
    add("trashed", { text: 0.4, deleted: true });
    expect(related()).toEqual(["outside", "inside"]);
    expect(related({ scope: { folderIds: ["home"] } })).toEqual(["inside"]);
    expect(related({ scope: { deletedOnly: true } })).toEqual(["trashed"]);
    expect(
      related({
        query: {
          combinator: "and",
          rules: [{ field: "folder", operator: "some", value: ["home"] }],
        },
      }),
    ).toEqual(["inside"]);
  });

  it("never finds a locked Note or a vector from another model", () => {
    add("locked", { text: 0.5, locked: true });
    add("older", { text: 0.5, model: "older-model" });
    add("open", { text: 0.6 });
    expect(related()).toEqual(["open"]);
  });

  it("stops at 100", () => {
    for (let index = 0; index < 120; index += 1) {
      add(`s${index}`, { text: 0.5 + index / 1000 });
      add(`m${index}`, { media: 0.5 + index / 1000 });
    }
    expect(related()).toHaveLength(100);
  });

  it("adds nothing to a search for exact matches", () => {
    add("near", { text: 0.6 });
    expect(related({ keywords: '"warm kitchen"' })).toEqual([]);
    expect(related({ keywordScopes: ["title"] })).toEqual([]);
  });
});
