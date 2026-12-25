import { saves } from "@pond/schema/db";
import { buildWhere, EMPTY_QUERY } from "@pond/schema/filters";
import type { Predicate } from "@pond/schema/filters";
import { FIELD_DESCRIPTORS } from "@pond/schema/filters/fields";
import Database from "better-sqlite3";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BACKGROUND_FIELDS,
  SEARCHED_BACKGROUND_FIELDS,
} from "../../shared/background-fields";
import type { LibraryQueryRequest } from "../../shared/library-query";
import { eventTables, libraryTables } from "../database/tables";
import { initializePondSchema } from "../db";
import { librarySortColumn, queryLibraryPage } from "./library-query";
import { querySidebarCounts } from "./sidebar-counts";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const columns = getTableColumns(saves);
const BACKGROUND = BACKGROUND_FIELDS.map((field) => columns[field].name);
const SEARCHED = SEARCHED_BACKGROUND_FIELDS.map((field) => columns[field].name);

/** Every sort the Library offers, read from the function that builds them. */
const SORT_KEYS = [
  ...librarySortColumn.toString().matchAll(/case "([a-zA-Z]+)"/g),
].flatMap(([, key]) => key ?? []);

/** Each filter accepts at least one of these. */
const FILTER_VALUES: ReadonlyArray<Predicate["value"]> = [
  "1",
  1,
  ["1", "2"],
  "local:1",
  "landscape",
  "16:9",
  { hex: "#0f766e", tolerance: 20 },
];

function isValidFilter(rule: Predicate): boolean {
  try {
    buildWhere({ combinator: "and", rules: [rule] });
    return true;
  } catch {
    return false;
  }
}

let statements: Array<string> = [];
let sqlite: Database.Database;

function openLibrary() {
  sqlite = new Database(":memory:", {
    verbose: (statement) => statements.push(String(statement)),
  });
  initializePondSchema(sqlite, () => false);
  const db = Object.assign(
    drizzle(sqlite, { schema: { ...libraryTables, ...eventTables } }),
    { $raw: sqlite },
  );
  statements = [];
  return db;
}

/** The columns from the list that any statement so far has named. */
function read(names: ReadonlyArray<string>): Array<string> {
  const text = statements.join("\n");
  return names.filter((name) => new RegExp(`\\b${name}\\b`).test(text));
}

function request(
  patch: Partial<LibraryQueryRequest> = {},
): LibraryQueryRequest {
  return { query: EMPTY_QUERY, sortKey: "savedAt", sortDir: "desc", ...patch };
}

describe.skipIf(!nativeAvailable())(
  "fields a background write may change without a refresh",
  () => {
    let db: ReturnType<typeof openLibrary>;
    beforeEach(() => {
      db = openLibrary();
    });
    afterEach(() => {
      sqlite.close();
    });

    it("are never read by the sidebar counts", () => {
      querySidebarCounts(db, ["hidden"], ["recent"]);
      expect(statements.length).toBeGreaterThan(5);
      expect(read([...BACKGROUND, ...SEARCHED])).toEqual([]);
    });

    it("are never read by an unfiltered list, in any scope or order", async () => {
      expect(SORT_KEYS.length).toBeGreaterThan(15);
      for (const sortKey of SORT_KEYS) {
        await queryLibraryPage(db, "library", request({ sortKey }));
      }
      await queryLibraryPage(
        db,
        "library",
        request({
          scope: {
            source: "web",
            untagged: true,
            notes: true,
            uncategorized: true,
            inbox: "review",
            folderIds: ["folder"],
            tag: "tag",
            saveIds: ["save"],
            savedSince: 1,
          },
        }),
        [],
        ["pinned"],
        ["hidden"],
      );
      expect(read([...BACKGROUND, ...SEARCHED])).toEqual([]);
    });

    it("are read by a filter or a search only when they are listed as searched", async () => {
      const fields = Object.values(FIELD_DESCRIPTORS);
      const filtered = new Set<string>();
      for (const field of fields) {
        for (const operator of field.comparators) {
          for (const value of FILTER_VALUES) {
            const rule = { field: field.id, operator, value };
            if (!isValidFilter(rule)) continue;
            filtered.add(field.id);
            await queryLibraryPage(
              db,
              "library",
              request({ query: { combinator: "and", rules: [rule] } }),
            );
          }
        }
      }
      expect([...filtered]).toEqual(fields.map((field) => field.id));
      await queryLibraryPage(db, "library", request({ keywords: "blue sky" }));
      expect(read(["caption", "sensitive_score", "dominant_colors"])).toEqual([
        "caption",
        "sensitive_score",
        "dominant_colors",
      ]);
      expect(read(BACKGROUND)).toEqual([]);
      const index = sqlite
        .prepare("select sql from sqlite_master where name = 'saves_fts'")
        .pluck()
        .get();
      statements = [String(index)];
      expect(read(["caption", "ocr_text", "transcript"])).toHaveLength(3);
      expect(read(BACKGROUND)).toEqual([]);
    });
  },
);
