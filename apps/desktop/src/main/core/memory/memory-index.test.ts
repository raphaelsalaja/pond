import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  utimes,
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
  backfillMemoryVectors,
  listMemoryIssues,
  listMemoryUnits,
  reconcileMemory,
  searchMemory,
} from "./memory-index";
import type { MemoryEmbedder } from "./memory-index";
import { createMemoryWriter } from "./memory-writer";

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
  const base = await mkdtemp(join(tmpdir(), "pond-memory-"));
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

/** A tiny embedder: one dimension per keyword, so nearest neighbours are predictable. */
const KEYWORDS = ["tea", "coffee", "review", "deploy"];
const embedder: MemoryEmbedder = {
  model: "test-embedder@1",
  embed: async (documents) =>
    documents.map((document) => {
      const text = `${document.title} ${document.text}`.toLowerCase();
      const vector = KEYWORDS.map((word) => (text.includes(word) ? 1 : 0));
      return vector.some(Boolean) ? vector : [0, 0, 0, 0.1];
    }),
};

function memoryFile(root: string, path: string): string {
  return join(root, "memory", ...path.split("/"));
}

/** Moves a file's times on, the way an edit in another app would, so the fingerprint can't match by chance. */
async function touch(path: string, seconds: number): Promise<void> {
  const when = new Date(Date.now() + seconds * 1000);
  await utimes(path, when, when);
}

describe.runIf(nativeAvailable())("memory index", () => {
  it("rebuilds from memory/ after the index is deleted, with nothing lost", async () => {
    const library = await fixture();
    let sqlite = library.open();
    const writer = createMemoryWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    const written = await Promise.all([
      writer.remember({
        libraryId: LIBRARY_ID,
        path: "Context.md",
        kind: "context",
        body: "# Context\n\nI drink tea while I review pull requests.",
        actor: "user",
      }),
      writer.remember({
        libraryId: LIBRARY_ID,
        path: "projects/pond.md",
        kind: "project_status",
        scope: "project:pond",
        body: "Deploy waits for the native tests.",
        actor: "fish:helper",
        saves: ["save-1", "save-2"],
        occurredAt: "2026-12-06T08:00:00.000Z",
      }),
      writer.remember({
        libraryId: LIBRARY_ID,
        kind: "preference",
        body: "Prefers coffee in the morning.",
        actor: "mcp:cursor",
      }),
    ]);
    expect(written.every((result) => result.ok)).toBe(true);
    await writeFile(
      memoryFile(library.root, "Voice.md"),
      "Short sentences. No filler.\n",
    );
    await reconcileMemory(sqlite, library.root);
    await backfillMemoryVectors(sqlite, embedder);
    const before = listMemoryUnits(sqlite);
    expect(before).toHaveLength(4);

    sqlite.close();
    await rm(library.indexFile);
    await rm(`${library.indexFile}-wal`, { force: true });
    await rm(`${library.indexFile}-shm`, { force: true });

    sqlite = library.open();
    expect(listMemoryUnits(sqlite)).toEqual([]);
    const report = await reconcileMemory(sqlite, library.root);
    expect(report).toMatchObject({
      indexed: 4,
      removed: 0,
      total: 4,
      issues: [],
    });
    expect(listMemoryUnits(sqlite)).toEqual(before);

    expect(
      searchMemory(sqlite, { query: "native tests" }).map(
        (hit) => hit.unit.path,
      ),
    ).toEqual(["projects/pond.md"]);
    await backfillMemoryVectors(sqlite, embedder);
    const [coffee] = await embedder.embed([{ title: "", text: "coffee" }]);
    expect(
      searchMemory(sqlite, { query: "", vector: coffee, limit: 1 })[0]?.unit
        .kind,
    ).toBe("preference");
  });

  it("picks up memory files added, edited, moved and removed in another app", async () => {
    const library = await fixture();
    const sqlite = library.open();
    const writer = createMemoryWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    const created = await writer.remember({
      libraryId: LIBRARY_ID,
      path: "habits.md",
      kind: "preference",
      body: "Drinks tea.",
      actor: "user",
    });
    if (!created.ok) throw new Error(created.error);
    await backfillMemoryVectors(sqlite, embedder);

    const path = memoryFile(library.root, "habits.md");
    const text = await readFile(path, "utf8");
    await writeFile(path, text.replace("Drinks tea.", "Drinks coffee now."));
    await touch(path, 5);
    await reconcileMemory(sqlite, library.root);
    expect(searchMemory(sqlite, { query: "tea" })).toEqual([]);
    expect(
      searchMemory(sqlite, { query: "coffee" }).map((hit) => hit.unit.id),
    ).toEqual([created.unit.id]);

    /** The old vector went with the old text, so it's embedded again from the edit. */
    expect(await backfillMemoryVectors(sqlite, embedder)).toEqual({
      embedded: 1,
      hasMore: false,
    });

    await mkdir(memoryFile(library.root, "archive"));
    await rename(path, memoryFile(library.root, "archive/habits.md"));
    await writeFile(memoryFile(library.root, "new.md"), "Ships on Fridays.\n");
    await reconcileMemory(sqlite, library.root);
    expect(listMemoryUnits(sqlite).map((unit) => [unit.path, unit.id])).toEqual(
      [
        ["archive/habits.md", created.unit.id],
        ["new.md", "file-new"],
      ],
    );

    await rm(memoryFile(library.root, "new.md"));
    const report = await reconcileMemory(sqlite, library.root);
    expect(report).toMatchObject({ removed: 1, total: 1 });
    expect(searchMemory(sqlite, { query: "Fridays" })).toEqual([]);
  });

  it("keeps an edit made outside Pond when Pond updates the same unit", async () => {
    const library = await fixture();
    const sqlite = library.open();
    const writer = createMemoryWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    const created = await writer.remember({
      libraryId: LIBRARY_ID,
      path: "rules.md",
      kind: "directive",
      body: "Run checks.",
      actor: "user",
    });
    if (!created.ok) throw new Error(created.error);
    const path = memoryFile(library.root, "rules.md");
    const text = await readFile(path, "utf8");
    await writeFile(
      path,
      text
        .replace("kind: directive", "kind: directive\nreviewedBy: me")
        .replace("scope: global", "scope: project:pond"),
    );
    await touch(path, 5);

    const updated = await writer.remember({
      libraryId: LIBRARY_ID,
      id: created.unit.id,
      body: "Run checks before pushing.",
      actor: "mcp:claude",
    });
    expect(updated.ok && updated.unit).toMatchObject({
      scope: "project:pond",
      actor: "mcp:claude",
      body: "Run checks before pushing.",
      extra: { reviewedBy: "me" },
    });
    expect(await readFile(path, "utf8")).toContain("reviewedBy: me");
  });

  it("reports malformed frontmatter, leaves the file alone, and indexes it once fixed", async () => {
    const library = await fixture();
    const sqlite = library.open();
    await mkdir(join(library.root, "memory"), { recursive: true });
    const broken = "---\nversion: 1\nid: [oops\n---\nSecret plan.\n";
    const path = memoryFile(library.root, "broken.md");
    await writeFile(path, broken);
    await writeFile(
      memoryFile(library.root, "fields.md"),
      "---\nversion: 1\nid: fields\nkind: world\nactor: user\n---\nNo date.\n",
    );
    await writeFile(memoryFile(library.root, "fine.md"), "Plain note.\n");

    const report = await reconcileMemory(sqlite, library.root);
    expect(report.total).toBe(1);
    expect(report.issues.map((issue) => [issue.path, issue.reason])).toEqual([
      ["broken.md", "frontmatter"],
      ["fields.md", "fields"],
    ]);
    expect(searchMemory(sqlite, { query: "secret plan" })).toEqual([]);
    expect(await readFile(path, "utf8")).toBe(broken);

    /** An unchanged broken file isn't read again. */
    expect(await reconcileMemory(sqlite, library.root)).toMatchObject({
      indexed: 0,
    });

    await writeFile(
      path,
      "---\nversion: 1\nid: fixed\nkind: world\nrecordedAt: 2026-12-07T10:00:00Z\nactor: user\n---\nSecret plan.\n",
    );
    await touch(path, 5);
    await reconcileMemory(sqlite, library.root);
    expect(
      searchMemory(sqlite, { query: "secret plan" }).map((hit) => hit.unit.id),
    ).toEqual(["fixed"]);
    expect(listMemoryIssues(sqlite).map((issue) => issue.path)).toEqual([
      "fields.md",
    ]);
  });

  it("refuses to overwrite a unit whose file was broken outside Pond", async () => {
    const library = await fixture();
    const sqlite = library.open();
    const writer = createMemoryWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    const created = await writer.remember({
      libraryId: LIBRARY_ID,
      path: "note.md",
      kind: "world",
      body: "Fact.",
      actor: "user",
    });
    if (!created.ok) throw new Error(created.error);
    const path = memoryFile(library.root, "note.md");
    const broken = (await readFile(path, "utf8")).replace(
      "kind: world",
      "kind: [",
    );
    await writeFile(path, broken);
    await touch(path, 5);

    const result = await writer.remember({
      libraryId: LIBRARY_ID,
      id: created.unit.id,
      body: "Changed.",
      actor: "user",
    });
    expect(result.ok).toBe(false);
    expect(await readFile(path, "utf8")).toBe(broken);
  });

  it("only writes to the Library it is bound to, and never over another file", async () => {
    const library = await fixture();
    const sqlite = library.open();
    const writer = createMemoryWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    expect(
      await writer.remember({
        libraryId: "library-b",
        kind: "world",
        body: "Wrong Library.",
        actor: "mcp:cursor",
      }),
    ).toEqual({ ok: false, error: "That memory is for a different Library." });
    expect(
      await writer.remember({
        libraryId: LIBRARY_ID,
        path: "../items/escape.md",
        kind: "world",
        body: "Escape.",
        actor: "mcp:cursor",
      }),
    ).toMatchObject({ ok: false });

    await mkdir(join(library.root, "memory"), { recursive: true });
    await writeFile(memoryFile(library.root, "Context.md"), "Mine.\n");
    expect(
      await writer.remember({
        libraryId: LIBRARY_ID,
        path: "Context.md",
        kind: "context",
        body: "Theirs.",
        actor: "mcp:cursor",
      }),
    ).toMatchObject({ ok: false });
    expect(await readFile(memoryFile(library.root, "Context.md"), "utf8")).toBe(
      "Mine.\n",
    );
    expect(listMemoryUnits(sqlite).map((unit) => unit.path)).toEqual([
      "Context.md",
    ]);
  });

  it("adds frontmatter to a plain file the first time Pond updates it", async () => {
    const library = await fixture();
    const sqlite = library.open();
    await mkdir(join(library.root, "memory"), { recursive: true });
    await writeFile(memoryFile(library.root, "Voice.md"), "Short sentences.\n");
    const writer = createMemoryWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    const updated = await writer.remember({
      libraryId: LIBRARY_ID,
      id: "file-Voice",
      body: "Short sentences. No filler.",
      actor: "user",
    });
    expect(updated.ok && updated.unit).toMatchObject({
      id: "file-Voice",
      kind: "context",
      managed: true,
    });
    expect(
      await readFile(memoryFile(library.root, "Voice.md"), "utf8"),
    ).toMatch(/^---\nversion: 1\nid: file-Voice\n/);
  });

  it("indexes the first of two files that share an id and reports the copy", async () => {
    const library = await fixture();
    const sqlite = library.open();
    const writer = createMemoryWriter({
      root: library.root,
      libraryId: LIBRARY_ID,
      sqlite,
    });
    const created = await writer.remember({
      libraryId: LIBRARY_ID,
      path: "a.md",
      kind: "world",
      body: "Original.",
      actor: "user",
    });
    if (!created.ok) throw new Error(created.error);
    await writeFile(
      memoryFile(library.root, "b.md"),
      await readFile(memoryFile(library.root, "a.md"), "utf8"),
    );
    const report = await reconcileMemory(sqlite, library.root);
    expect(report.issues).toMatchObject([
      { path: "b.md", reason: "duplicate-id" },
    ]);
    expect(listMemoryUnits(sqlite).map((unit) => unit.path)).toEqual(["a.md"]);
  });
});
