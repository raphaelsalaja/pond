import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import type { EmbeddingDocument } from "../embedding-input";
import {
  nextTextEmbeddingIds,
  runTextEmbeddingBatch,
} from "./text-embedding-batch";
import type { TextEmbeddingBatchDeps } from "./text-embedding-batch";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

function library(
  documents: Record<string, Partial<EmbeddingDocument>>,
  overrides: Partial<TextEmbeddingBatchDeps> = {},
) {
  const recorded: Array<[string, string]> = [];
  const deps: TextEmbeddingBatchDeps = {
    next: (after, limit) =>
      Object.keys(documents)
        .filter((id) => id > after)
        .slice(0, limit),
    read: (id) => ({
      title: null,
      text: "",
      input: `input-${id}`,
      content: `content-${id}`,
      ...documents[id],
    }),
    embed: async () => [1, 0],
    record: async (id, _vector, input) => {
      recorded.push([id, input]);
    },
    ...overrides,
  };
  return { deps, recorded };
}

describe("text embedding batch", () => {
  it("embeds Saves with words and records the input they were built from", async () => {
    const { deps, recorded } = library({
      a: { title: "Receipt" },
      b: { title: "  " },
      c: { text: "tide tables" },
      d: { title: "Gone", input: null },
    });
    await expect(runTextEmbeddingBatch("", deps)).resolves.toEqual({
      state: "embedded",
      after: "d",
      count: 2,
      waiting: 0,
    });
    expect(recorded).toEqual([
      ["a", "input-a"],
      ["c", "input-c"],
    ]);
    await expect(runTextEmbeddingBatch("d", deps)).resolves.toEqual({
      state: "idle",
    });
  });

  it("goes on past a Save the model can't read", async () => {
    const { deps, recorded } = library(
      { a: { title: "One" }, b: { title: "Two" }, c: { title: "Three" } },
      {
        embed: async (title) => {
          if (title === "Two") throw new Error("too long");
          return [1, 0];
        },
      },
    );
    await expect(runTextEmbeddingBatch("", deps)).resolves.toEqual({
      state: "embedded",
      after: "c",
      count: 2,
      waiting: 0,
    });
    expect(recorded.map(([id]) => id)).toEqual(["a", "c"]);
  });

  it("reports each Save it finished, and goes on past one whose words can't be read", async () => {
    const done: Array<string> = [];
    const failed: Array<string> = [];
    const { deps, recorded } = library(
      { a: { title: "One" }, b: { title: "Two" }, c: { title: " " } },
      { onDone: (id) => done.push(id), onError: (id) => failed.push(id) },
    );
    const read = deps.read;
    deps.read = (id) => {
      if (id === "b") throw new Error("database is locked");
      return read(id);
    };
    await expect(runTextEmbeddingBatch("", deps)).resolves.toEqual({
      state: "embedded",
      after: "c",
      count: 1,
      waiting: 0,
    });
    expect(recorded.map(([id]) => id)).toEqual(["a"]);
    expect(done).toEqual(["a", "c"]);
    expect(failed).toEqual(["b"]);
  });

  it("takes the Library's vector only when it was built from the same words", async () => {
    const built: Array<string | null> = [];
    const asked: Array<[string, string | null]> = [];
    const { deps, recorded } = library(
      { a: { title: "One" }, b: { title: "Two" }, c: { title: "Three" } },
      {
        held: async (id) =>
          id === "c" ? null : { model: "m", input: "content-a", vector: [1] },
        adopt: async (id, held, document) => {
          asked.push([id, document.content]);
          return held.input === document.content;
        },
        embed: async (title) => {
          built.push(title);
          return [1, 0];
        },
      },
    );
    await expect(runTextEmbeddingBatch("", deps)).resolves.toEqual({
      state: "embedded",
      after: "c",
      count: 3,
      waiting: 0,
    });
    expect(asked).toEqual([
      ["a", "content-a"],
      ["b", "content-b"],
    ]);
    expect(built).toEqual(["Two", "Three"]);
    expect(recorded.map(([id]) => id)).toEqual(["b", "c"]);
  });

  it("leaves Saves for another computer where this one builds none, without reading their words", async () => {
    const read: Array<string> = [];
    const waited: Array<string> = [];
    const done: Array<string> = [];
    const { deps, recorded } = library(
      { a: { title: "One" }, b: { title: "Two" }, c: { title: "Three" } },
      {
        held: async (id) =>
          id === "b" ? null : { model: "m", input: "content-a", vector: [1] },
        adopt: async (_id, held, document) => held.input === document.content,
        embed: undefined,
        onWaiting: (id) => waited.push(id),
        onDone: (id) => done.push(id),
      },
    );
    const base = deps.read;
    deps.read = (id) => {
      read.push(id);
      return base(id);
    };
    await expect(runTextEmbeddingBatch("", deps)).resolves.toEqual({
      state: "embedded",
      after: "c",
      count: 1,
      waiting: 2,
    });
    /** `b` has no file in the Library, so nothing about it is read. */
    expect(read).toEqual(["a", "c"]);
    expect(waited).toEqual(["b", "c"]);
    expect(done).toEqual(["a"]);
    expect(recorded).toEqual([]);
  });

  it("stops at a model that keeps failing and comes back to the same Saves", async () => {
    const failed: Array<string> = [];
    const { deps, recorded } = library(
      {
        a: { title: "One" },
        b: { title: "Two" },
        c: { title: "Three" },
        d: { title: "Four" },
        e: { title: "Five" },
      },
      {
        embed: async (title) => {
          if (title === "One") return [1, 0];
          throw new Error("model missing");
        },
        onError: (id) => failed.push(id),
      },
    );
    await expect(runTextEmbeddingBatch("", deps)).resolves.toEqual({
      state: "failing",
      after: "a",
      count: 1,
    });
    expect(failed).toEqual(["b", "c", "d"]);
    expect(recorded.map(([id]) => id)).toEqual(["a"]);
  });

  it("yields between Saves when the computer gets busy, and ends quietly when the Library closes", async () => {
    let busy = false;
    const paused = library(
      { a: { title: "One" }, b: { title: "Two" } },
      { shouldStop: () => busy },
    );
    paused.deps.record = async (id) => {
      paused.recorded.push([id, ""]);
      busy = true;
    };
    await expect(runTextEmbeddingBatch("", paused.deps)).resolves.toEqual({
      state: "stopped",
      after: "a",
      count: 1,
    });

    const failed: Array<string> = [];
    const closing = library(
      { a: { title: "One" } },
      {
        embed: async () => {
          throw new Error("worker ended");
        },
        closing: () => true,
        onError: (id) => failed.push(id),
      },
    );
    await expect(runTextEmbeddingBatch("", closing.deps)).resolves.toEqual({
      state: "stopped",
      after: "",
      count: 0,
    });
    expect(failed).toEqual([]);
  });
});

describe.skipIf(!nativeAvailable())("Saves that need a text vector", () => {
  it("picks missing, outdated and changed vectors, in order, and nothing deleted or unfinished", () => {
    const sqlite = new Database(":memory:");
    sqlite.exec(`CREATE TABLE saves (
      id TEXT PRIMARY KEY, status TEXT, deleted_at INTEGER,
      embedding_model TEXT, embedding_input TEXT)`);
    const insert = sqlite.prepare("INSERT INTO saves VALUES (?, ?, ?, ?, ?)");
    insert.run("a-current", "complete", null, "text-2", "input");
    insert.run("b-missing", "complete", null, null, null);
    insert.run("c-old-model", "complete", null, "text-1", "input");
    insert.run("d-changed", "complete", null, "text-2", null);
    insert.run("e-deleted", "complete", 1, null, null);
    insert.run("f-pending", "pending", null, null, null);
    insert.run("g-missing", "complete", null, null, null);
    try {
      expect(nextTextEmbeddingIds(sqlite, "text-2", "", 3)).toEqual([
        "b-missing",
        "c-old-model",
        "d-changed",
      ]);
      expect(nextTextEmbeddingIds(sqlite, "text-2", "d-changed", 3)).toEqual([
        "g-missing",
      ]);
    } finally {
      sqlite.close();
    }
  });
});
