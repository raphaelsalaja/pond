import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { loadSqliteVec } from "../vec-index";
import {
  getExcerpt,
  listExcerptIssues,
  listExcerpts,
  reconcileExcerpts,
} from "./excerpt-index";
import { createExcerptWriter } from "./excerpt-writer";
import type { ExcerptDraft } from "./excerpt-writer";

/** better-sqlite3 is built for Electron's ABI; `test:native` runs this file under Electron. */
function nativeAvailable(): boolean {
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

const LIBRARY_ID = "library-a";
const roots: Array<string> = [];
const opened: Array<Database.Database> = [];

afterEach(async () => {
  for (const db of opened.splice(0)) if (db.open) db.close();
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function fixture() {
  const base = await mkdtemp(join(tmpdir(), "pond-excerpts-"));
  roots.push(base);
  const root = join(base, "My Pond.pond");
  const indexFile = join(base, "indexes", `${LIBRARY_ID}.db`);
  await mkdir(join(base, "indexes"), { recursive: true });
  await mkdir(root, { recursive: true });
  const open = () => {
    const sqlite = openSqlite(indexFile);
    opened.push(sqlite);
    initializePondSchema(sqlite, loadSqliteVec);
    return sqlite;
  };
  return { root, indexFile, open };
}

const draft: ExcerptDraft = {
  kind: "text",
  source: "save-1",
  asset: "note.md",
  sourceTitle: "Pricing research",
  sourceSha256: null,
  actor: "user",
  comments: [],
  selector: {
    quote: { exact: "The middle plan wins.", prefix: "", suffix: "" },
    position: { start: 10, end: 31 },
    heading: null,
  },
  body: "The middle plan wins.",
};

describe.runIf(nativeAvailable())("Excerpt store", () => {
  it("writes one file per Excerpt and rebuilds the index from the files", async () => {
    const library = await fixture();
    let sqlite = library.open();
    const changed: Array<string> = [];
    const writer = createExcerptWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
      changed: (ids) => changed.push(...ids),
    });
    const first = await writer.create(LIBRARY_ID, draft, [
      { name: "chart.png", bytes: new Uint8Array([1, 2, 3]) },
    ]);
    const second = await writer.create(LIBRARY_ID, {
      ...draft,
      source: "save-2",
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(changed).toEqual([first.excerpt.id, second.excerpt.id]);
    const files = (await readdir(join(library.root, "excerpts"))).sort();
    expect(files).toEqual(
      [
        `${first.excerpt.id}.files`,
        `${first.excerpt.id}.md`,
        `${second.excerpt.id}.md`,
      ].sort(),
    );

    sqlite.close();
    await rm(library.indexFile, { force: true });
    sqlite = library.open();
    expect(listExcerpts(sqlite)).toEqual([]);
    const report = await reconcileExcerpts(sqlite, library.root);
    expect(report).toMatchObject({ indexed: 2, removed: 0, total: 2 });
    expect(getExcerpt(sqlite, first.excerpt.id)).toEqual(first.excerpt);
    expect(
      listExcerpts(sqlite, { sourceId: "save-2" }).map((item) => item.id),
    ).toEqual([second.excerpt.id]);
  });

  it("reports unreadable, newer and copied files and never overwrites them", async () => {
    const library = await fixture();
    const sqlite = library.open();
    const writer = createExcerptWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    const made = await writer.create(LIBRARY_ID, draft);
    if (!made.ok) throw new Error(made.error);
    const dir = join(library.root, "excerpts");
    const path = join(dir, `${made.excerpt.id}.md`);
    const original = await readFile(path, "utf8");

    await writeFile(join(dir, `${made.excerpt.id} copy.md`), original);
    const newer = original.replace("version: 1", "version: 9");
    await writeFile(path, newer);
    const report = await reconcileExcerpts(sqlite, library.root);
    expect(report.total).toBe(0);
    expect(
      listExcerptIssues(sqlite)
        .map((issue) => issue.reason)
        .sort(),
    ).toEqual(["duplicate-id", "version"]);

    const update = await writer.update(
      LIBRARY_ID,
      made.excerpt.id,
      (current) => ({
        ...current,
        body: "Changed.",
      }),
    );
    expect(update.ok).toBe(false);
    const removed = await writer.remove(LIBRARY_ID, made.excerpt.id);
    expect(removed.ok).toBe(false);
    expect(await readFile(path, "utf8")).toBe(newer);
  });

  it("deletes with a backup that puts the Excerpt back as it was", async () => {
    const library = await fixture();
    const sqlite = library.open();
    const writer = createExcerptWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    const made = await writer.create(LIBRARY_ID, draft, [
      { name: "chart.png", bytes: new Uint8Array([9]) },
    ]);
    if (!made.ok) throw new Error(made.error);
    const removed = await writer.remove(LIBRARY_ID, made.excerpt.id);
    if (!removed.ok || !removed.backup) throw new Error("not removed");
    expect(getExcerpt(sqlite, made.excerpt.id)).toBeNull();
    expect(await readdir(join(library.root, "excerpts"))).toEqual([]);

    const restored = await writer.restore(LIBRARY_ID, removed.backup);
    expect(restored).toEqual({ ok: true, excerpt: made.excerpt });
    const image = await readFile(
      join(library.root, "excerpts", `${made.excerpt.id}.files`, "chart.png"),
    );
    expect([...image]).toEqual([9]);
  });

  it("updates from the file on disk and keeps capturedAt", async () => {
    const library = await fixture();
    const sqlite = library.open();
    let now = new Date("2026-12-13T09:00:00.000Z");
    const writer = createExcerptWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
      now: () => now,
    });
    const made = await writer.create(LIBRARY_ID, draft);
    if (!made.ok) throw new Error(made.error);
    now = new Date("2026-12-14T09:00:00.000Z");
    const updated = await writer.update(
      LIBRARY_ID,
      made.excerpt.id,
      (current) => ({
        ...current,
        body: "The middle plan still wins.",
      }),
    );
    expect(updated.ok && updated.excerpt).toMatchObject({
      capturedAt: "2026-12-13T09:00:00.000Z",
      updatedAt: "2026-12-14T09:00:00.000Z",
      body: "The middle plan still wins.",
    });
  });

  it("refuses a write for another Library and images over the limit", async () => {
    const library = await fixture();
    const sqlite = library.open();
    const writer = createExcerptWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    expect(await writer.create("library-b", draft)).toMatchObject({
      ok: false,
    });
    const big = await writer.create(LIBRARY_ID, draft, [
      { name: "big.bin", bytes: new Uint8Array(26 * 1024 * 1024) },
    ]);
    expect(big).toMatchObject({ ok: false });
    expect(listExcerpts(sqlite)).toEqual([]);
  });
});
