import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { DEFAULT_PREFS, saves } from "@pond/schema/db";
import type { Prefs } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  embeddingDimensions,
  textEmbeddingVersion,
} from "../../../shared/embeddings";
import type { WireSyncAction } from "../../../shared/wire";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { clearTextEmbeddings, readEmbeddingDocument } from "../embedding-input";
import { executeBatch } from "../executor";
import { knnVec } from "../vec-index";
import {
  readLibraryTextVector,
  writeLibraryTextVector,
} from "./library-vector";
import { createTextEmbeddingWorker } from "./text-embedding-worker";

interface WorkerState {
  prefs: Prefs;
  listeners: Set<(prefs: Prefs) => void>;
  embedded: Array<string | null>;
  sent: Array<WireSyncAction>;
}

const state: WorkerState = {
  prefs: DEFAULT_PREFS,
  listeners: new Set(),
  embedded: [],
  sent: [],
};

const unit = Array.from({ length: embeddingDimensions() }, (_, at) =>
  at === 0 ? 1 : 0,
);

/** The real Library and index, with a model that answers at once and prefs held here. */
const worker = createTextEmbeddingWorker({
  runsHere: true,
  getDb,
  getPrefs: async () => state.prefs,
  subscribePrefs(listener) {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  },
  async embed(title) {
    state.embedded.push(title);
    return unit;
  },
  announce: (action) => state.sent.push(action),
  pace: () => ({
    hidden: false,
    focused: true,
    onBattery: false,
    thermal: "nominal",
    reliefAt: null,
  }),
});

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

function setPrefs(semanticSearch: boolean, processOnThisDevice: boolean): void {
  state.prefs = {
    ...DEFAULT_PREFS,
    ai: { ...DEFAULT_PREFS.ai, semanticSearch },
    system: { ...DEFAULT_PREFS.system, processOnThisDevice },
  };
  for (const listener of state.listeners) listener(state.prefs);
}

/** Moves the worker's clock on, with real pauses between for the files it reads and writes. */
async function settle(ms: number): Promise<void> {
  for (let step = 0; step < 10; step += 1) {
    await vi.advanceTimersByTimeAsync(ms / 10);
    await sleep(5);
  }
}

async function row(id: string) {
  const db = await getDb();
  const found = db.select().from(saves).where(eq(saves.id, id)).get();
  if (!found) throw new Error(`${id} is missing`);
  return found;
}

async function indexed(): Promise<Array<string>> {
  const db = await getDb();
  return knnVec(db.$raw, "text", unit, 5).map((hit) => hit.id);
}

describe.skipIf(!nativeAvailable())("text vectors without a window", () => {
  let root = "";
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pond-text-embedding-"));
    invalidatePaths();
    resolvePaths(join(root, "Vectors.pond"), root);
    await executeBatch(
      ["receipt", "untitled"].map((id) => ({
        kind: "create" as const,
        model: "save" as const,
        id,
        data: {
          id,
          source: "local" as const,
          sourceId: id,
          url: `pond:local/${id}`,
          status: "complete" as const,
          title: id === "receipt" ? "Receipt" : null,
        },
      })),
    );
  });
  afterAll(() => {
    closeDb();
    invalidatePaths();
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });
  beforeEach(() => {
    vi.useFakeTimers();
    state.embedded.length = 0;
    state.sent.length = 0;
  });
  afterEach(() => {
    worker.stop();
    vi.useRealTimers();
  });

  it("builds nothing until this computer and the Library both ask for it", async () => {
    setPrefs(true, false);
    worker.start();
    await settle(10_000);
    expect(state.embedded).toEqual([]);

    setPrefs(false, true);
    await settle(10_000);
    expect(state.embedded).toEqual([]);
    expect((await row("receipt")).embeddingModel).toBeNull();
  });

  it("embeds, indexes and announces every Save with words once switched on", async () => {
    setPrefs(false, true);
    worker.start();
    await settle(10_000);
    setPrefs(true, true);
    await settle(10_000);

    expect(state.embedded).toEqual(["Receipt"]);
    const stored = await row("receipt");
    expect(stored.embeddingModel).toBe(textEmbeddingVersion());
    expect(stored.embeddingInput).toMatch(/^[0-9a-f]{64}$/);
    expect(await indexed()).toEqual(["receipt"]);
    /** The Library keeps the vector with what it was built from, for the next computer. */
    await vi.waitFor(async () =>
      expect(await readLibraryTextVector("receipt")).toMatchObject({
        model: textEmbeddingVersion(),
        input: stored.embeddingInput,
        vector: unit,
      }),
    );
    expect((await row("untitled")).embeddingModel).toBeNull();
    expect(state.sent).toEqual([
      expect.objectContaining({
        modelName: "save",
        modelId: "receipt",
        action: "U",
        data: {
          embeddingModel: textEmbeddingVersion(),
          embeddingInput: stored.embeddingInput,
        },
      }),
    ]);

    /** Nothing changed, so another pass embeds nothing. */
    worker.restart();
    await settle(10_000);
    expect(state.embedded).toEqual(["Receipt"]);
  });

  it("embeds a Save again when its words change", async () => {
    setPrefs(true, true);
    worker.start();
    await settle(10_000);
    const before = (await row("receipt")).embeddingInput;

    await executeBatch([
      {
        kind: "update",
        model: "save",
        id: "receipt",
        before: { title: "Receipt" },
        patch: { title: "Glaze tests" },
        meta: { actor: "user", actorReason: "test:rename" },
      },
    ]);
    expect((await row("receipt")).embeddingInput).toBeNull();
    worker.kick("receipt");
    worker.kick("untitled");
    await settle(10_000);

    expect(state.embedded).toEqual(["Glaze tests"]);
    const after = (await row("receipt")).embeddingInput;
    expect(after).toMatch(/^[0-9a-f]{64}$/);
    expect(after).not.toBe(before);
  });

  it("takes the Library's vector on a computer that builds none", async () => {
    setPrefs(true, false);
    const db = await getDb();
    /** As on a computer that has the Library's files and an index of its own still to fill. */
    expect(clearTextEmbeddings(db.$raw)).toEqual(["receipt"]);
    worker.start();
    await settle(10_000);
    await vi.waitFor(async () =>
      expect((await row("receipt")).embeddingModel).toBe(
        textEmbeddingVersion(),
      ),
    );
    expect(state.embedded).toEqual([]);
    expect(await indexed()).toEqual(["receipt"]);
    expect(state.sent).toHaveLength(1);

    /** The words changed, so the vector in the Library no longer describes them. */
    await executeBatch([
      {
        kind: "update",
        model: "save",
        id: "receipt",
        before: { title: "Glaze tests" },
        patch: { title: "Kiln log" },
        meta: { actor: "user", actorReason: "test:rename" },
      },
    ]);
    worker.kick("receipt");
    await settle(10_000);
    expect((await row("receipt")).embeddingInput).toBeNull();
    expect(state.embedded).toEqual([]);

    /** Another computer builds the new one, and it arrives with the Library's files. */
    const input = readEmbeddingDocument(db, "receipt").input ?? "";
    await writeLibraryTextVector("receipt", {
      model: textEmbeddingVersion(),
      input,
      vector: unit,
    });
    worker.kick("receipt");
    await settle(10_000);
    await vi.waitFor(async () =>
      expect((await row("receipt")).embeddingInput).toBe(input),
    );
    expect(state.embedded).toEqual([]);
  });

  it("looks again for vectors it is waiting on, where nothing reports them arriving", async () => {
    setPrefs(true, false);
    const db = await getDb();
    await executeBatch([
      {
        kind: "update",
        model: "save",
        id: "receipt",
        before: { title: "Kiln log" },
        patch: { title: "Slip recipes" },
        meta: { actor: "user", actorReason: "test:rename" },
      },
    ]);
    worker.start();
    await settle(10_000);
    expect((await row("receipt")).embeddingInput).toBeNull();

    const input = readEmbeddingDocument(db, "receipt").input ?? "";
    await writeLibraryTextVector("receipt", {
      model: textEmbeddingVersion(),
      input,
      vector: unit,
    });
    await settle(11 * 60_000);
    await vi.waitFor(async () =>
      expect((await row("receipt")).embeddingInput).toBe(input),
    );
  });

  it("forgets vectors that are asked to be built again", async () => {
    setPrefs(true, false);
    const db = await getDb();
    expect(clearTextEmbeddings(db.$raw, ["receipt", "untitled"])).toEqual([
      "receipt",
    ]);
    expect(await indexed()).toEqual([]);
    expect(await row("receipt")).toMatchObject({
      embedding: null,
      embeddingModel: null,
      embeddingInput: null,
    });
    expect(clearTextEmbeddings(db.$raw)).toEqual([]);
  });
});
