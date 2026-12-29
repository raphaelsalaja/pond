import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { recordDocumentText } from "../document-text/document-text";
import { clearTextEmbeddings, readEmbeddingDocument } from "../embedding-input";
import { executeBatch } from "../executor";
import { persistSave } from "../persist-save";
import { knnVec } from "../vec-index";
import {
  readLibraryTextVector,
  removeLibraryTextVector,
  writeLibraryTextVector,
} from "./library-vector";
import { createTextEmbeddingWorker } from "./text-embedding-worker";

interface WorkerState {
  prefs: Prefs;
  listeners: Set<(prefs: Prefs) => void>;
  embedded: Array<string | null>;
  sent: Array<WireSyncAction>;
  hot: boolean;
  /** Whether a watcher reports vectors arriving in the Library. */
  watches: boolean;
  /** What the model does with a title, before it answers. */
  onEmbed: (title: string | null) => void | Promise<void>;
}

const state: WorkerState = {
  prefs: DEFAULT_PREFS,
  listeners: new Set(),
  embedded: [],
  sent: [],
  hot: false,
  watches: true,
  onEmbed: () => {},
};

/** The ticks the worker has begun and not finished. Each reads and writes the Library's real files. */
const working = new Set<Promise<void>>();

const unit = Array.from({ length: embeddingDimensions() }, (_, at) =>
  at === 0 ? 1 : 0,
);

/** The real Library and index, with a model that answers at once and prefs held here. */
const worker = createTextEmbeddingWorker({
  runsHere: true,
  get watches() {
    return state.watches;
  },
  getDb,
  getPrefs: async () => state.prefs,
  subscribePrefs(listener) {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  },
  async embed(title) {
    await state.onEmbed(title);
    state.embedded.push(title);
    return unit;
  },
  announce: (action) => state.sent.push(action),
  pace: () => ({
    hidden: false,
    focused: true,
    onBattery: false,
    thermal: state.hot ? "serious" : "nominal",
    reliefAt: null,
  }),
  run(tick) {
    const work = tick().finally(() => working.delete(work));
    working.add(work);
  },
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

/** Waits for the worker to end what it has begun, however long its files take on this computer. */
async function idle(): Promise<void> {
  while (working.size > 0) await Promise.all(working);
}

/**
 * Moves the worker's clock on a step at a time. The clock stands still while the worker reads
 * and writes its files, so how fast the disk is never decides what the test sees.
 */
async function settle(ms: number): Promise<void> {
  for (let step = 0; step < 20; step += 1) {
    await vi.advanceTimersByTimeAsync(ms / 20);
    await idle();
  }
}

/** The vector the Library holds for a Save with no files of its own. */
function held(id: string) {
  return readLibraryTextVector({ id, files: [] });
}

/** Another computer builds the vector for the Save's words as they are now, and it syncs in. */
async function arrives(id: string): Promise<string> {
  const content = readEmbeddingDocument(await getDb(), id).content ?? "";
  await writeLibraryTextVector(
    { id, files: [] },
    { model: textEmbeddingVersion(), input: content, vector: unit },
  );
  return content;
}

async function rename(id: string, from: string, to: string): Promise<void> {
  await executeBatch([
    {
      kind: "update",
      model: "save",
      id,
      before: { title: from },
      patch: { title: to },
      meta: { actor: "user", actorReason: "test:rename" },
    },
  ]);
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
    state.hot = false;
    state.watches = true;
    state.onEmbed = () => {};
  });
  afterEach(async () => {
    worker.stop();
    /** A tick still reading a file would otherwise end inside the next test. */
    await idle();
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
    expect(await held("receipt")).toEqual({
      model: textEmbeddingVersion(),
      input: readEmbeddingDocument(await getDb(), "receipt").content,
      vector: unit,
    });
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
    /** A Save that just changed is left a moment, in case more of its words are on the way. */
    await settle(10_000);
    expect(state.embedded).toEqual([]);
    await settle(10_000);

    expect(state.embedded).toEqual(["Glaze tests"]);
    const after = (await row("receipt")).embeddingInput;
    expect(after).toMatch(/^[0-9a-f]{64}$/);
    expect(after).not.toBe(before);
  });

  it("keeps the Saves a batch didn't reach, and tries a Save that failed again", async () => {
    setPrefs(true, true);
    await executeBatch(
      ["bowl", "cup", "jug"].map((id) => ({
        kind: "create" as const,
        model: "save" as const,
        id,
        data: {
          id,
          source: "local" as const,
          sourceId: id,
          url: `pond:local/${id}`,
          status: "complete" as const,
          title: id,
        },
      })),
    );
    worker.start();
    await settle(10_000);
    expect(state.embedded).toEqual(["bowl", "cup", "jug"]);
    state.embedded.length = 0;

    const db = await getDb();
    clearTextEmbeddings(db.$raw, ["bowl", "cup", "jug"]);
    /** With the Library's copies gone too, as after Reprocess, each has to be built. */
    for (const id of ["bowl", "cup", "jug"]) {
      await removeLibraryTextVector({ id, files: [] });
    }
    /** The computer gets hot after the first Save, and the model can't read the second the first time. */
    let refused = false;
    state.onEmbed = (title) => {
      if (title === "bowl") state.hot = true;
      if (title === "cup" && !refused) {
        refused = true;
        throw new Error("too long");
      }
    };
    for (const id of ["bowl", "cup", "jug"]) worker.kick(id);
    await settle(30_000);
    expect(state.embedded).toEqual(["bowl"]);

    state.hot = false;
    await settle(30_000);
    expect(state.embedded).toEqual(["bowl", "jug"]);
    expect((await row("cup")).embeddingModel).toBeNull();

    await settle(6 * 60_000);
    expect(state.embedded).toEqual(["bowl", "jug", "cup"]);
    expect((await row("cup")).embeddingModel).toBe(textEmbeddingVersion());
  });

  it("embeds a Save again when its words change while its vector is being built", async () => {
    setPrefs(true, true);
    worker.start();
    await settle(10_000);
    state.embedded.length = 0;
    await rename("jug", "jug", "Jug");
    /** A caption lands while the model is still reading the old words, as a window's would. */
    let changed = false;
    state.onEmbed = async () => {
      if (changed) return;
      changed = true;
      await rename("jug", "Jug", "Jug with a blue glaze");
      worker.kick("jug");
    };
    worker.kick("jug");
    await settle(20_000);
    expect(state.embedded).toEqual(["Jug"]);
    expect((await row("jug")).embeddingInput).toBeNull();

    /** The pass is long over, so only the queue can bring the Save back. */
    await settle(20_000);
    expect(state.embedded).toEqual(["Jug", "Jug with a blue glaze"]);
    expect((await row("jug")).embeddingInput).toMatch(/^[0-9a-f]{64}$/);
  });

  it("takes the Library's vector on a computer that builds none", async () => {
    setPrefs(true, false);
    const db = await getDb();
    /** As on a computer that has the Library's files and an index of its own still to fill. */
    expect(clearTextEmbeddings(db.$raw, ["receipt"])).toEqual(["receipt"]);
    worker.start();
    await settle(10_000);
    expect((await row("receipt")).embeddingModel).toBe(textEmbeddingVersion());
    expect(state.embedded).toEqual([]);
    expect(await indexed()).toContain("receipt");
    expect(state.sent).toHaveLength(1);

    /** The words changed, so the vector in the Library no longer describes them. */
    await rename("receipt", "Glaze tests", "Kiln log");
    worker.kick("receipt");
    await settle(30_000);
    expect((await row("receipt")).embeddingInput).toBeNull();

    await arrives("receipt");
    worker.kick("receipt", "vector");
    await settle(5000);
    expect((await row("receipt")).embeddingInput).toMatch(/^[0-9a-f]{64}$/);
    expect(state.embedded).toEqual([]);
  });

  it("builds a vector again when a PDF's text is read, and doesn't take the old one back", async () => {
    setPrefs(true, true);
    const db = await getDb();
    const before = await held("receipt");
    expect(before?.input).toBe(readEmbeddingDocument(db, "receipt").content);

    /** What the document text worker does: store the text, then ask for the vector again. */
    recordDocumentText(db.$raw, {
      saveId: "receipt",
      source: "pdf",
      status: "ok",
      body: "Cone 6 firing schedule",
    });
    await persistSave(
      "receipt",
      { embeddingModel: null },
      { actorReason: "document-text" },
    );
    worker.start();
    worker.kick("receipt");
    await settle(30_000);

    expect(state.embedded).toEqual(["Kiln log"]);
    expect((await row("receipt")).embeddingModel).toBe(textEmbeddingVersion());
    const after = await held("receipt");
    expect(after?.input).toBe(readEmbeddingDocument(db, "receipt").content);
    expect(after?.input).not.toBe(before?.input);
  });

  it("waits for the watcher to report a vector, and walks nothing meanwhile", async () => {
    setPrefs(true, false);
    await rename("receipt", "Kiln log", "Slip recipes");
    worker.start();
    await settle(10_000);
    expect((await row("receipt")).embeddingInput).toBeNull();

    /** The file is there, but only a look at every Save would find it without the watcher. */
    await arrives("receipt");
    await settle(7 * 60 * 60_000);
    expect((await row("receipt")).embeddingInput).toBeNull();

    worker.kick("receipt", "vector");
    await settle(5000);
    expect((await row("receipt")).embeddingInput).toMatch(/^[0-9a-f]{64}$/);
  });

  it("looks again where nothing reports vectors arriving, less often each time nothing came", async () => {
    setPrefs(true, false);
    state.watches = false;
    await rename("receipt", "Slip recipes", "Ash glazes");
    worker.start();
    /** The first look, then a second ten minutes on, both finding nothing. */
    await settle(12 * 60_000);
    expect((await row("receipt")).embeddingInput).toBeNull();

    /** The third look comes twenty minutes after the second, not ten. */
    await arrives("receipt");
    await settle(13 * 60_000);
    expect((await row("receipt")).embeddingInput).toBeNull();
    await settle(8 * 60_000);
    expect((await row("receipt")).embeddingInput).toMatch(/^[0-9a-f]{64}$/);
  });

  it("gives a Save another computer changed time for that computer's vector", async () => {
    setPrefs(true, true);
    await rename("receipt", "Ash glazes", "Test tiles");
    worker.start();
    await settle(10_000);
    state.embedded.length = 0;
    await rename("receipt", "Test tiles", "Wax resist");

    worker.kick("receipt", "synced");
    await settle(60_000);
    expect(state.embedded).toEqual([]);

    /** It arrives within the wait, so nothing is built here and the file isn't written twice. */
    await arrives("receipt");
    worker.kick("receipt", "vector");
    await settle(40_000);
    expect(state.embedded).toEqual([]);
    expect((await row("receipt")).embeddingInput).toMatch(/^[0-9a-f]{64}$/);

    /** One that never arrives is built here once the wait is over. */
    await rename("receipt", "Wax resist", "Sgraffito");
    worker.kick("receipt", "synced");
    await settle(100_000);
    expect(state.embedded).toEqual(["Sgraffito"]);
  });

  it("forgets vectors that are asked to be built again", async () => {
    setPrefs(true, false);
    const db = await getDb();
    expect(clearTextEmbeddings(db.$raw, ["receipt", "untitled"])).toEqual([
      "receipt",
    ]);
    expect(await indexed()).not.toContain("receipt");
    expect(await row("receipt")).toMatchObject({
      embedding: null,
      embeddingModel: null,
      embeddingInput: null,
    });
    expect(clearTextEmbeddings(db.$raw)).toHaveLength(3);
    expect(await indexed()).toEqual([]);
  });
});
