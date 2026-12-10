import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { openSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { loadSqliteVec } from "../vec-index";
import { correctMemory } from "./corrections";
import { consolidate } from "./extract";
import { isExtractor } from "./extraction";
import { memoryEvidence, memoryMarks } from "./format";
import {
  getMemoryUnit,
  listMemoryUnits,
  reconcileMemory,
  searchMemory,
} from "./memory-index";
import { createMemoryWriter } from "./memory-writer";
import { recallMemory } from "./recall";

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

async function library() {
  const base = await mkdtemp(join(tmpdir(), "pond-memory-corrections-"));
  roots.push(base);
  const root = join(base, "My Pond.pond");
  await mkdir(root, { recursive: true });
  const index = (name: string) => {
    const sqlite = openSqlite(join(base, name));
    opened.push(sqlite);
    initializePondSchema(sqlite, loadSqliteVec);
    return sqlite;
  };
  const sqlite = index(`${LIBRARY_ID}.db`);
  let clock = Date.parse("2026-12-09T00:00:00.000Z");
  const now = () => new Date((clock += 1000));
  const writer = createMemoryWriter({
    root,
    libraryId: LIBRARY_ID,
    sqlite,
    now,
  });
  const correct = async (correction: Parameters<typeof correctMemory>[2]) => {
    const result = await correctMemory(
      writer,
      { sqlite, root },
      correction,
      now,
    );
    if (!result.ok) throw new Error(result.error);
    return result.unit;
  };
  /** A new, empty index read back from `memory/`, the way Pond rebuilds a deleted one. */
  const rebuilt = async () => {
    const fresh = index("rebuilt.db");
    await reconcileMemory(fresh, root);
    return fresh;
  };
  return { root, sqlite, writer, correct, rebuilt };
}

const recallDeps = { vector: null, citeSaves: async () => new Map() };

describe.runIf(nativeAvailable())("memory corrections", () => {
  describe("after every kind of correction", () => {
    let root = "";
    let fresh: Database.Database;
    const ids = {
      posters: "",
      repeat: "",
      studio: "",
      deadline: "",
      wrong: "",
    };

    /** Writes a file per memory and correction, then builds a second index from them; a busy Windows CI runner stretches that past 5 s, so it runs once here. */
    beforeAll(async () => {
      const made = await library();
      root = made.root;
      const { writer, correct, rebuilt } = made;
      const write = async (
        body: string,
        fields: {
          saves?: Array<string>;
          chats?: Array<string>;
          contradicts?: Array<string>;
        } = {},
      ) => {
        const result = await writer.remember({
          libraryId: LIBRARY_ID,
          kind: "world",
          actor: "extractor:koi",
          body,
          ...fields,
        });
        if (!result.ok) throw new Error(result.error);
        return result.unit.id;
      };
      ids.posters = await write("The person collects Swiss railway posters.", {
        saves: ["save-a", "save-b"],
        chats: ["chat-1"],
      });
      ids.repeat = await write("Swiss railway posters are what they collect.", {
        saves: ["save-c"],
        chats: ["chat-2"],
        contradicts: [ids.posters],
      });
      ids.studio = await write("Their studio is in Lisbon.");
      ids.deadline = await write("The poster book ships in March.");
      ids.wrong = await write("They dislike serif type.");

      await correct({
        action: "edit",
        id: ids.studio,
        body: "Their studio moved to Porto in 2026.",
      });
      await correct({ action: "confirm", id: ids.studio });
      await correct({ action: "stale", id: ids.deadline });
      await correct({ action: "forget", id: ids.wrong });
      await correct({ action: "merge", id: ids.posters, from: ids.repeat });
      await correct({
        action: "unlink",
        id: ids.posters,
        link: "save",
        target: "save-b",
      });

      fresh = await rebuilt();
    }, 30_000);

    it("keeps every correction in the files, so a rebuilt index has them all", async () => {
      const { posters, repeat, studio, deadline, wrong } = ids;
      const read = (id: string) => {
        const unit = getMemoryUnit(fresh, id);
        if (!unit) throw new Error(`${id} isn't in the rebuilt index`);
        return {
          unit,
          marks: memoryMarks(unit),
          evidence: memoryEvidence(unit),
        };
      };

      const edited = read(studio);
      expect(edited.unit.body).toBe("Their studio moved to Porto in 2026.");
      expect(edited.unit.actor).toBe("user");
      expect(edited.marks.confirmedAt).not.toBeNull();

      expect(read(deadline).marks.staleAt).not.toBeNull();
      expect(read(wrong).marks.forgottenAt).not.toBeNull();

      const kept = read(posters);
      expect(kept.unit.saves).toEqual(["save-a", "save-c"]);
      expect(kept.evidence).toEqual({
        chats: ["chat-1", "chat-2"],
        contradicts: [],
        entities: [],
      });
      expect(read(repeat).marks.mergedInto).toBe(posters);

      /** Recall and listings leave out what the person retired; the files still hold it. */
      expect(
        listMemoryUnits(fresh)
          .map((unit) => unit.id)
          .toSorted(),
      ).toEqual([posters, studio].toSorted());
      const recalled = await recallMemory(
        fresh,
        { query: "poster book serif railway", maxTokens: 2000 },
        recallDeps,
      );
      expect(recalled.memories.map((memory) => memory.id)).toEqual([posters]);
      expect(
        await readFile(join(root, "memory", `${wrong}.md`), "utf8"),
      ).toContain("forgottenAt:");
    });
  });

  it("doesn't learn a forgotten fact again", async () => {
    const { sqlite, writer, correct } = await library();
    const written = await writer.remember({
      libraryId: LIBRARY_ID,
      kind: "preference",
      actor: "extractor:koi",
      body: "They prefer dark mode in every app.",
    });
    if (!written.ok) throw new Error(written.error);
    await correct({ action: "forget", id: written.unit.id });

    const fact = { text: "They prefer dark mode in every app." };
    const candidates = searchMemory(sqlite, {
      query: fact.text,
      includeRetired: true,
    }).map((hit) => hit.unit);
    expect(consolidate(fact, candidates, isExtractor)).toEqual({
      action: "known",
      id: written.unit.id,
    });
    expect(searchMemory(sqlite, { query: fact.text })).toEqual([]);
  });

  it("brings a stale or merged memory back with Restore", async () => {
    const { writer, correct, rebuilt } = await library();
    const written = await writer.remember({
      libraryId: LIBRARY_ID,
      kind: "project_status",
      actor: "user",
      body: "Pond 2.0 is in beta.",
    });
    if (!written.ok) throw new Error(written.error);
    await correct({ action: "stale", id: written.unit.id });
    const restored = await correct({ action: "restore", id: written.unit.id });
    expect(memoryMarks(restored).staleAt).toBeNull();
    expect(listMemoryUnits(await rebuilt()).map((unit) => unit.id)).toEqual([
      written.unit.id,
    ]);
  });

  it("refuses to merge a memory into itself or one that doesn't exist", async () => {
    const { sqlite, root, writer } = await library();
    const written = await writer.remember({
      libraryId: LIBRARY_ID,
      kind: "world",
      actor: "user",
      body: "Pond stores Saves as files.",
    });
    if (!written.ok) throw new Error(written.error);
    const id = written.unit.id;
    await expect(
      correctMemory(
        writer,
        { sqlite, root },
        { action: "merge", id, from: id },
      ),
    ).resolves.toEqual({ ok: false, error: "Choose another memory to merge." });
    await expect(
      correctMemory(
        writer,
        { sqlite, root },
        { action: "merge", id, from: "missing" },
      ),
    ).resolves.toEqual({ ok: false, error: "No memory has that id." });
    expect(memoryMarks(getMemoryUnit(sqlite, id) ?? written.unit)).toEqual({
      confirmedAt: null,
      staleAt: null,
      forgottenAt: null,
      mergedInto: null,
    });
  });
});
