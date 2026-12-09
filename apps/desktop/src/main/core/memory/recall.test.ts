import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { countTokens } from "gpt-tokenizer";
import { afterEach, describe, expect, it } from "vitest";
import { openSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { loadSqliteVec } from "../vec-index";
import { createMemoryWriter } from "./memory-writer";
import type { RememberInput } from "./memory-writer";
import { recallMemory } from "./recall";
import type { RecallDeps, RecalledSave } from "./recall";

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

async function library(units: Array<Omit<RememberInput, "libraryId">>) {
  const base = await mkdtemp(join(tmpdir(), "pond-recall-"));
  roots.push(base);
  const root = join(base, "My Pond.pond");
  await mkdir(root, { recursive: true });
  const sqlite = openSqlite(join(base, `${LIBRARY_ID}.db`));
  opened.push(sqlite);
  initializePondSchema(sqlite, loadSqliteVec);
  const writer = createMemoryWriter({ root, libraryId: LIBRARY_ID, sqlite });
  const ids: Array<string> = [];
  for (const unit of units) {
    const result = await writer.remember({ libraryId: LIBRARY_ID, ...unit });
    if (!result.ok) throw new Error(result.error);
    ids.push(result.unit.id);
  }
  return { sqlite, ids, writer };
}

const SAVES = new Map<string, RecalledSave>([
  [
    "save-1",
    { id: "save-1", title: "Deploy checklist", url: "https://a.test" },
  ],
]);

const deps: RecallDeps = {
  vector: null,
  citeSaves: async (ids: ReadonlyArray<string>) =>
    new Map(ids.flatMap((id) => (SAVES.has(id) ? [[id, SAVES.get(id)!]] : []))),
};

const filler = (words: number) =>
  Array.from({ length: words }, (_, index) => `deploy step ${index}`).join(" ");

describe.runIf(nativeAvailable())("recall", () => {
  it("packs the best matches into the token budget and never goes over", async () => {
    const { sqlite } = await library(
      Array.from({ length: 12 }, (_, index) => ({
        kind: "project_status" as const,
        scope: "project:pond",
        body: `Deploy note ${index}. ${filler(30)}`,
        actor: "mcp:test",
      })),
    );
    const recall = await recallMemory(
      sqlite,
      { query: "deploy", maxTokens: 600 },
      deps,
    );
    expect(recall.memories.length).toBeGreaterThan(1);
    expect(recall.memories.length).toBeLessThan(12);
    expect(recall.omitted).toBe(12 - recall.memories.length);
    expect(recall.tokens).toBeLessThanOrEqual(600);
    /** No heading, no Saves: nothing spent on empty fields or a title that repeats the id. */
    expect(recall.memories[0]).not.toHaveProperty("title");
    expect(recall.memories[0]).not.toHaveProperty("saves");
    expect(countTokens(JSON.stringify(recall.memories))).toBeLessThanOrEqual(
      600 + recall.memories.length + 2,
    );
  });

  it("cites the live Saves a memory points to, and skips the rest", async () => {
    const { sqlite } = await library([
      {
        kind: "project_status",
        scope: "project:pond",
        body: "Deploys wait for the native tests.",
        actor: "mcp:test",
        saves: ["save-1", "save-gone"],
      },
    ]);
    const recall = await recallMemory(sqlite, { query: "deploys" }, deps);
    expect(recall.memories).toEqual([
      expect.objectContaining({
        text: "Deploys wait for the native tests.",
        scope: "project:pond",
        saves: [SAVES.get("save-1")],
      }),
    ]);
  });

  it("cuts the best match when it alone is over the budget", async () => {
    const { sqlite } = await library([
      {
        kind: "world",
        body: `Deploy handbook. ${filler(400)}`,
        actor: "user",
      },
    ]);
    const recall = await recallMemory(
      sqlite,
      { query: "deploy handbook", maxTokens: 150 },
      deps,
    );
    expect(recall.memories).toHaveLength(1);
    expect(recall.memories[0]?.truncated).toBe(true);
    expect(recall.memories[0]?.text.startsWith("Deploy handbook.")).toBe(true);
    expect(recall.tokens).toBeLessThanOrEqual(150);
  });

  it("leaves out a memory another match supersedes", async () => {
    const { sqlite, ids, writer } = await library([
      {
        kind: "preference",
        body: "Prefers tea while reviewing.",
        actor: "user",
      },
    ]);
    const newer = await writer.remember({
      libraryId: LIBRARY_ID,
      kind: "preference",
      body: "Switched to coffee while reviewing.",
      actor: "user",
      supersedes: ids[0] ?? null,
    });
    if (!newer.ok) throw new Error(newer.error);
    const recall = await recallMemory(sqlite, { query: "reviewing" }, deps);
    expect(recall.memories.map((memory) => memory.id)).toEqual([newer.unit.id]);
  });

  it("filters by scope and kind", async () => {
    const { sqlite } = await library([
      { kind: "preference", body: "Coffee before review.", actor: "user" },
      {
        kind: "project_status",
        scope: "project:pond",
        body: "Review waits on proof screenshots.",
        actor: "mcp:test",
      },
    ]);
    const scoped = await recallMemory(
      sqlite,
      { query: "review", scopes: ["project:pond"] },
      deps,
    );
    expect(scoped.memories.map((memory) => memory.scope)).toEqual([
      "project:pond",
    ]);
    const kinds = await recallMemory(
      sqlite,
      { query: "review", kinds: ["preference"] },
      deps,
    );
    expect(kinds.memories.map((memory) => memory.kind)).toEqual(["preference"]);
  });
});
