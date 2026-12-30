import { saves } from "@pond/schema/db";
import type { NewSave } from "@pond/schema/db";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { eventTables, libraryTables } from "../database/tables";
import { initializePondSchema } from "../db";
import { querySelectionSummary } from "./selection-summary";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const ROWS_PER_INSERT = 100;

const opened: Array<Database.Database> = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

function library(rows: Array<Partial<NewSave> & { id: string }>) {
  const raw = new Database(":memory:");
  opened.push(raw);
  initializePondSchema(raw, () => false);
  const db = Object.assign(
    drizzle(raw, { schema: { ...libraryTables, ...eventTables } }),
    { $raw: raw },
  );
  /** SQLite takes a bounded number of values in one statement. */
  for (let at = 0; at < rows.length; at += ROWS_PER_INSERT) {
    db.insert(saves)
      .values(
        rows.slice(at, at + ROWS_PER_INSERT).map((row) => ({
          source: "local" as const,
          sourceId: row.id,
          url: `pond:local/${row.id}`,
          status: "complete" as const,
          ...row,
        })),
      )
      .run();
  }
  return db;
}

describe.skipIf(!nativeAvailable())("selection summary", () => {
  it("adds up what the Saves share, and sizes the ones with no stored size", async () => {
    const db = library([
      {
        id: "sized",
        tags: ["Design", "Red"],
        rating: 4,
        notes: "Same",
        favorite: true,
        fileSize: 100,
      },
      {
        id: "files",
        tags: ["design"],
        rating: 4,
        notes: "Same",
        favorite: true,
        files: [
          { kind: "original", path: "a.jpg", size: 30, sha256: "a" },
          { kind: "thumbnail", path: "t.webp", size: 900, sha256: "b" },
        ],
      },
      {
        id: "note",
        rating: 4,
        notes: "Same",
        mediaType: "text",
        description: "Hello",
      },
    ]);
    expect(await querySelectionSummary(db, ["files", "sized"])).toEqual({
      count: 2,
      notes: "Same",
      rating: 4,
      favorite: true,
      size: 130,
      tags: [
        { name: "design", count: 2 },
        { name: "Red", count: 1 },
      ],
    });
    expect(
      await querySelectionSummary(db, ["note", "sized", "missing"]),
    ).toMatchObject({ count: 2, favorite: false, size: 105 });
  });

  it("reports values that differ anywhere in a large selection as mixed", async () => {
    const ids = Array.from({ length: 4500 }, (_, index) => `save-${index}`);
    const db = library(
      ids.map((id, index) => ({
        id,
        fileSize: 1,
        tags: ["All"],
        rating: index === 4499 ? 2 : null,
        notes: index === 2100 ? "Other" : null,
      })),
    );
    expect(await querySelectionSummary(db, ids)).toEqual({
      count: 4500,
      notes: null,
      rating: null,
      favorite: false,
      size: 4500,
      tags: [{ name: "All", count: 4500 }],
    });
    expect(await querySelectionSummary(db, ids.slice(0, 2100))).toMatchObject({
      count: 2100,
      notes: "",
      rating: 0,
    });
  });
});
