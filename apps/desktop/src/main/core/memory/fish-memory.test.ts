import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type {
  AssistantChange,
  AssistantMetadata,
} from "../../../shared/assistant";
import { openSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { memoryTools } from "../agent/memory-tools";
import { reviewChanges, reviewDependencies } from "../agent/review";
import { loadSqliteVec } from "../vec-index";
import {
  CHAT_RECALL_TOKENS,
  CHAT_STANDING_TOKENS,
  chatMemory,
  chatMemoryContext,
} from "./chat-memory";
import { getMemoryUnit, listMemoryUnits } from "./memory-index";
import { createMemoryWriter } from "./memory-writer";
import { recallMemory } from "./recall";
import type { RecallDeps } from "./recall";
import { reflectMemory } from "./reflect";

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
  const base = await mkdtemp(join(tmpdir(), "pond-fish-memory-"));
  roots.push(base);
  const root = join(base, "My Pond.pond");
  await mkdir(root, { recursive: true });
  const sqlite = openSqlite(join(base, `${LIBRARY_ID}.db`));
  opened.push(sqlite);
  initializePondSchema(sqlite, loadSqliteVec);
  let clock = Date.parse("2026-12-09T00:00:00.000Z");
  const writer = createMemoryWriter({
    root,
    libraryId: LIBRARY_ID,
    sqlite,
    now: () => new Date((clock += 1000)),
  });
  return { root, sqlite, writer };
}

const deps: RecallDeps = { vector: null, citeSaves: async () => new Map() };

describe.runIf(nativeAvailable())("memory a fish chat starts with", () => {
  it("leads with the person's context and rules, then recalls for the opening message", async () => {
    const { sqlite, writer } = await library();
    const write = async (fields: {
      kind: "context" | "directive" | "project_status" | "preference";
      body: string;
      scope?: string;
      path?: string;
      supersedes?: string;
    }) => {
      const result = await writer.remember({
        libraryId: LIBRARY_ID,
        actor: "user",
        ...fields,
      });
      if (!result.ok) throw new Error(result.error);
      return result.unit.id;
    };
    await write({
      kind: "directive",
      scope: "project:pond",
      body: "Run pnpm check before every PR.",
    });
    await write({
      kind: "directive",
      path: "Rules-for-Agents.md",
      body: "Write plainly.",
    });
    await write({
      kind: "context",
      path: "Context.md",
      body: "Raph designs and builds Pond.",
    });
    const old = await write({
      kind: "project_status",
      scope: "project:pond",
      body: "Deploys wait for a manual sign-off.",
    });
    await write({
      kind: "project_status",
      scope: "project:pond",
      body: "Deploys wait for the native tests to pass.",
      supersedes: old,
    });
    await write({ kind: "preference", body: "Prefers serif posters." });

    const memory = await chatMemory(sqlite, "How do deploys work?", deps);
    expect(memory.standing.memories.map((unit) => unit.text)).toEqual([
      "Raph designs and builds Pond.",
      "Write plainly.",
      "Run pnpm check before every PR.",
    ]);
    expect(memory.recalled?.memories.map((unit) => unit.text)).toEqual([
      "Deploys wait for the native tests to pass.",
    ]);
    expect(memory.standing.tokens).toBeLessThanOrEqual(CHAT_STANDING_TOKENS);
    expect(memory.recalled?.tokens).toBeLessThanOrEqual(CHAT_RECALL_TOKENS);
    const context = chatMemoryContext(memory);
    expect(context).toContain("Raph designs and builds Pond.");
    expect(context).toContain("Deploys wait for the native tests to pass.");
    expect(context).not.toContain("manual sign-off");
  });

  it("fits standing memory into its budget and says how much was left out", async () => {
    const { sqlite, writer } = await library();
    const long = Array.from({ length: 400 }, (_, i) => `rule ${i}`).join(". ");
    for (const path of ["a.md", "b.md", "c.md"]) {
      const result = await writer.remember({
        libraryId: LIBRARY_ID,
        actor: "user",
        kind: "directive",
        path,
        body: long,
      });
      if (!result.ok) throw new Error(result.error);
    }
    const memory = await chatMemory(sqlite, "", deps);
    expect(memory.recalled).toBeNull();
    expect(memory.standing.tokens).toBeLessThanOrEqual(CHAT_STANDING_TOKENS);
    expect(memory.standing.omitted).toBeGreaterThan(0);
    expect(chatMemoryContext(memory)).toMatch(/more didn't fit/);
  });

  it("adds nothing to a chat when there's no memory", async () => {
    const { sqlite } = await library();
    expect(chatMemoryContext(await chatMemory(sqlite, "Hi", deps))).toBe("");
  });
});

describe.runIf(nativeAvailable())("taking back a fish's memory", () => {
  it("removes exactly the write the person undid", async () => {
    const { root, sqlite, writer } = await library();
    const written = await writer.remember({
      libraryId: LIBRARY_ID,
      actor: "fish:koi",
      kind: "preference",
      body: "Prefers serif posters.",
    });
    if (!written.ok) throw new Error(written.error);
    const { id, recordedAt } = written.unit;
    await expect(
      writer.forget({ libraryId: "library-b", id, recordedAt }),
    ).resolves.toEqual({
      ok: false,
      error: "That memory is for a different Library.",
    });
    await expect(
      writer.forget({ libraryId: LIBRARY_ID, id, recordedAt }),
    ).resolves.toEqual({ ok: true });
    expect(getMemoryUnit(sqlite, id)).toBeNull();
    expect(await readdir(join(root, "memory"))).toEqual([]);
    await expect(
      writer.forget({ libraryId: LIBRARY_ID, id, recordedAt }),
    ).resolves.toEqual({ ok: true });
  });

  it("keeps a memory edited since, in Pond or another app", async () => {
    const { root, sqlite, writer } = await library();
    const written = await writer.remember({
      libraryId: LIBRARY_ID,
      actor: "fish:koi",
      kind: "preference",
      body: "Prefers serif posters.",
    });
    if (!written.ok) throw new Error(written.error);
    const { id, recordedAt, path } = written.unit;
    const edited = await writer.remember({
      libraryId: LIBRARY_ID,
      actor: "user",
      id,
      body: "Prefers serif posters, set large.",
    });
    if (!edited.ok) throw new Error(edited.error);
    await expect(
      writer.forget({ libraryId: LIBRARY_ID, id, recordedAt }),
    ).resolves.toEqual({
      ok: false,
      error: "This memory changed since. Your newer edit was kept.",
    });
    expect(getMemoryUnit(sqlite, id)?.body).toBe(
      "Prefers serif posters, set large.",
    );

    /** Rewritten in another app without the memory's frontmatter: the file isn't that memory any more, so it stays. */
    await writeFile(join(root, "memory", path), "# Posters\n\nSerif, large.\n");
    await expect(
      writer.forget({
        libraryId: LIBRARY_ID,
        id,
        recordedAt: edited.unit.recordedAt,
      }),
    ).resolves.toEqual({ ok: true });
    expect(await readdir(join(root, "memory"))).toEqual([path]);
  });
});

describe.runIf(nativeAvailable())("a fish's recall and remember", () => {
  it("answers from memory, and writes a memory only once the person approves it", async () => {
    const { sqlite, writer } = await library();
    const seeded = await writer.remember({
      libraryId: LIBRARY_ID,
      actor: "user",
      kind: "project_status",
      scope: "project:pond",
      body: "Deploys wait for the native tests to pass.",
    });
    if (!seeded.ok) throw new Error(seeded.error);
    const changes: Array<AssistantChange> = [];
    const tools = memoryTools(
      {
        signal: new AbortController().signal,
        actor: "fish:koi",
        libraryId: () => LIBRARY_ID,
        admit: async (ids) => new Set(ids),
        read: () => false,
        propose: (change) => changes.push(change),
      },
      {
        recallActiveMemory: (input) => recallMemory(sqlite, input, deps),
        reflectActiveMemory: (input) => reflectMemory(sqlite, input, deps),
      },
    );
    const tool = (name: string) => {
      const found = tools.find((entry) => entry.name === name);
      if (!found) throw new Error(`Missing ${name}`);
      return found;
    };

    await expect(
      tool("recall").execute({ query: "when do deploys go out" }),
    ).resolves.toMatchObject({
      memories: [{ text: "Deploys wait for the native tests to pass." }],
    });

    await tool("remember").execute({
      text: "Windows builds ship a day after the Mac build.",
      kind: "project_status",
      scope: "project:pond",
    });
    expect(listMemoryUnits(sqlite)).toHaveLength(1);

    let metadata: AssistantMetadata = { changes };
    const review = (action: "apply" | "undo" | "dismiss") =>
      reviewChanges(
        {
          messageId: "reply",
          changeIds: changes.map((change) => change.id),
          action,
        },
        {
          ...reviewDependencies,
          message: async () => ({ role: "assistant", metadata }),
          saveMetadata: async (_id, next) => {
            metadata = structuredClone(next);
          },
          rememberMemory: (input) => writer.remember(input),
          forgetMemory: (input) => writer.forget(input),
        },
      );

    await review("apply");
    const [applied] = metadata.changes ?? [];
    expect(applied).toMatchObject({ status: "applied" });
    const written = listMemoryUnits(sqlite).find(
      (unit) => unit.actor === "fish:koi",
    );
    expect(written).toMatchObject({
      kind: "project_status",
      scope: "project:pond",
      body: "Windows builds ship a day after the Mac build.",
    });
    await expect(
      tool("recall").execute({ query: "Windows builds" }),
    ).resolves.toMatchObject({
      memories: [{ text: "Windows builds ship a day after the Mac build." }],
    });

    await review("undo");
    expect(metadata.changes?.[0]).toMatchObject({ status: "undone" });
    expect(listMemoryUnits(sqlite).map((unit) => unit.id)).toEqual([
      seeded.unit.id,
    ]);
  });
});
