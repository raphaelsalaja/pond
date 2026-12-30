import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { openSqlite, wrapSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { loadSqliteVec } from "../vec-index";
import { embedLibraryMemory } from "./library-memory";
import type { MemoryEmbedder } from "./memory-index";
import { createMemoryWriter } from "./memory-writer";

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

const roots: Array<string> = [];
const opened: Array<Database.Database> = [];

afterEach(async () => {
  for (const sqlite of opened.splice(0)) if (sqlite.open) sqlite.close();
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

/** A Library with one remembered note and no vector for it yet. */
async function libraryWithMemory(libraryId: string) {
  const base = await mkdtemp(join(tmpdir(), "pond-library-memory-"));
  roots.push(base);
  const root = join(base, "My Pond.pond");
  await mkdir(join(base, "indexes"), { recursive: true });
  await mkdir(root, { recursive: true });
  const sqlite = openSqlite(join(base, "indexes", `${libraryId}.db`));
  opened.push(sqlite);
  initializePondSchema(sqlite, loadSqliteVec);
  await createMemoryWriter({ root, libraryId, sqlite }).remember({
    libraryId,
    path: "Context.md",
    kind: "context",
    body: "# Context\n\nI drink tea while I review pull requests.",
    actor: "user",
  });
  return { sqlite, db: wrapSqlite(sqlite) };
}

const MODEL = "test-embedder@1";

const ModelsSchema = z.array(
  z.object({ embedding_model: z.string().nullable() }),
);

/** Whether every remembered note in this index has a vector from the test embedder. */
function embedded(sqlite: Database.Database): boolean {
  const units = ModelsSchema.parse(
    sqlite.prepare("SELECT embedding_model FROM memory_units").all(),
  );
  return (
    units.length > 0 && units.every((unit) => unit.embedding_model === MODEL)
  );
}

describe.runIf(nativeAvailable())("embedLibraryMemory", () => {
  it("embeds a Library opened while another Library's pass is still running", async () => {
    const first = await libraryWithMemory("library-a");
    const second = await libraryWithMemory("library-b");
    const slow = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const slowEmbedder: MemoryEmbedder = {
      model: MODEL,
      embed: async (documents) => {
        started.resolve();
        await slow.promise;
        return documents.map(() => [1, 0, 0, 0]);
      },
    };
    const quickEmbedder: MemoryEmbedder = {
      model: MODEL,
      embed: async (documents) => documents.map(() => [0, 1, 0, 0]),
    };

    embedLibraryMemory(first.db, async () => slowEmbedder);
    await started.promise;
    /** The second Library opens while the first is still being embedded. */
    embedLibraryMemory(second.db, async () => quickEmbedder);
    await nextTurn();

    expect(embedded(second.sqlite)).toBe(true);
    expect(embedded(first.sqlite)).toBe(false);

    slow.resolve();
    await nextTurn();
    expect(embedded(first.sqlite)).toBe(true);
  });

  it("runs one pass at a time for a Library", async () => {
    const library = await libraryWithMemory("library-a");
    const slow = Promise.withResolvers<void>();
    let passes = 0;
    const embedder: MemoryEmbedder = {
      model: MODEL,
      embed: async (documents) => {
        passes += 1;
        await slow.promise;
        return documents.map(() => [1, 0, 0, 0]);
      },
    };

    embedLibraryMemory(library.db, async () => embedder);
    embedLibraryMemory(library.db, async () => embedder);
    await nextTurn();
    slow.resolve();
    await nextTurn();

    expect(passes).toBe(1);
    expect(embedded(library.sqlite)).toBe(true);
  });
});
