import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createChangeBatcher,
  libraryChangeAt,
  startLibraryWatch,
} from "./library-watch";
import type { LibraryChanges } from "./library-watch";

describe("libraryChangeAt", () => {
  it("maps a Save's record and directory to its id", () => {
    expect(libraryChangeAt("items/abc.info/info.json")).toEqual({
      kind: "save",
      id: "abc",
    });
    expect(libraryChangeAt(String.raw`items\abc.info`)).toEqual({
      kind: "save",
      id: "abc",
    });
    expect(libraryChangeAt("organization.json")).toEqual({
      kind: "organization",
    });
    expect(libraryChangeAt("tags.json")).toEqual({ kind: "tags" });
    expect(libraryChangeAt("settings.json")).toEqual({ kind: "settings" });
  });

  it("maps a Save's vector file to its id", () => {
    expect(libraryChangeAt("items/abc.info/embedding.json")).toEqual({
      kind: "vector",
      id: "abc",
    });
    expect(libraryChangeAt("items/abc.info/.embedding.json.1.tmp")).toBeNull();
    expect(libraryChangeAt("items/abc.info/enrichment.json")).toBeNull();
  });

  it("ignores files Pond writes beside a record and other Library files", () => {
    expect(libraryChangeAt("items/abc.info/photo_thumbnail.png")).toBeNull();
    expect(libraryChangeAt("items/._abc.info")).toBeNull();
    expect(libraryChangeAt("items")).toBeNull();
    expect(libraryChangeAt("metadata.json")).toBeNull();
    expect(libraryChangeAt(".organization.json.tmp")).toBeNull();
    expect(libraryChangeAt(".tags.json.tmp")).toBeNull();
    expect(libraryChangeAt(".settings.json.tmp")).toBeNull();
  });

  it("maps any visible path under requests/ to a requests change", () => {
    expect(libraryChangeAt("requests/a1/request.json")).toEqual({
      kind: "requests",
    });
    expect(libraryChangeAt("requests/a1")).toEqual({ kind: "requests" });
    expect(libraryChangeAt("requests/a1/.request.json.icloud")).toBeNull();
  });

  it("maps any visible path under memory/ to a memory change", () => {
    expect(libraryChangeAt("memory/Context.md")).toEqual({ kind: "memory" });
    expect(libraryChangeAt(String.raw`memory\projects\pond.md`)).toEqual({
      kind: "memory",
    });
    expect(libraryChangeAt("memory/projects")).toEqual({ kind: "memory" });
    expect(libraryChangeAt("memory")).toEqual({ kind: "memory" });
    expect(libraryChangeAt("memory/.memory-01J.tmp")).toBeNull();
    expect(libraryChangeAt("memory/._Context.md")).toBeNull();
  });

  it("maps any visible path under excerpts/ to an Excerpts change", () => {
    expect(libraryChangeAt("excerpts/01JZ9QK3M4N5P6Q7R8S9T0V1W2.md")).toEqual({
      kind: "excerpts",
    });
    expect(
      libraryChangeAt("excerpts/01JZ9QK3M4N5P6Q7R8S9T0V1W2.files/image.png"),
    ).toEqual({ kind: "excerpts" });
    expect(libraryChangeAt("excerpts/.excerpt-01J.tmp")).toBeNull();
  });
});

describe("createChangeBatcher", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("applies a burst of changes once the Library is quiet", async () => {
    vi.useFakeTimers();
    const batches: Array<LibraryChanges> = [];
    const batcher = createChangeBatcher({
      quietMs: 100,
      maxWaitMs: 1000,
      apply: async (changes) => {
        batches.push(changes);
      },
    });
    batcher.add({ kind: "save", id: "a" });
    await vi.advanceTimersByTimeAsync(50);
    batcher.add({ kind: "save", id: "b" });
    batcher.add({ kind: "save", id: "a" });
    batcher.add({ kind: "organization" });
    await vi.advanceTimersByTimeAsync(99);
    expect(batches).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(batches).toEqual([
      { saves: new Set(["a", "b"]), organization: true },
    ]);
  });

  it("applies a vector that arrives on its own", async () => {
    vi.useFakeTimers();
    const batches: Array<LibraryChanges> = [];
    const batcher = createChangeBatcher({
      apply: async (changes) => {
        batches.push(changes);
      },
    });
    batcher.add({ kind: "vector", id: "a" });
    batcher.add({ kind: "vector", id: "a" });
    batcher.add({ kind: "vector", id: "b" });
    await vi.advanceTimersByTimeAsync(800);
    expect(batches).toEqual([
      {
        saves: new Set(),
        organization: false,
        vectors: new Set(["a", "b"]),
      },
    ]);
    batcher.stop();
  });

  it("applies a change under memory/ on its own", async () => {
    vi.useFakeTimers();
    const batches: Array<LibraryChanges> = [];
    const batcher = createChangeBatcher({
      quietMs: 100,
      maxWaitMs: 1000,
      apply: async (changes) => {
        batches.push(changes);
      },
    });
    batcher.add({ kind: "memory" });
    await vi.advanceTimersByTimeAsync(100);
    expect(batches).toEqual([
      { saves: new Set(), organization: false, memory: true },
    ]);
  });

  it("applies a change under excerpts/ on its own", async () => {
    vi.useFakeTimers();
    const batches: Array<LibraryChanges> = [];
    const batcher = createChangeBatcher({
      quietMs: 100,
      maxWaitMs: 1000,
      apply: async (changes) => {
        batches.push(changes);
      },
    });
    batcher.add({ kind: "excerpts" });
    await vi.advanceTimersByTimeAsync(100);
    expect(batches).toEqual([
      { saves: new Set(), organization: false, excerpts: true },
    ]);
  });

  it("applies steady change by the deadline and never overlaps batches", async () => {
    vi.useFakeTimers();
    const batches: Array<LibraryChanges> = [];
    const releases: Array<() => void> = [];
    const batcher = createChangeBatcher({
      quietMs: 100,
      maxWaitMs: 300,
      apply: async (changes) => {
        batches.push(changes);
        await new Promise<void>((resolve) => {
          releases.push(resolve);
        });
      },
    });
    for (let step = 0; step < 4; step += 1) {
      batcher.add({ kind: "save", id: `s${step}` });
      await vi.advanceTimersByTimeAsync(80);
    }
    expect(batches).toHaveLength(1);
    batcher.add({ kind: "save", id: "late" });
    await vi.advanceTimersByTimeAsync(500);
    expect(batches).toHaveLength(1);
    releases[0]?.();
    await vi.advanceTimersByTimeAsync(100);
    expect(batches[1]).toEqual({
      saves: new Set(["late"]),
      organization: false,
    });
    batcher.stop();
  });
});

describe("startLibraryWatch", () => {
  const roots: Array<string> = [];
  afterEach(async () => {
    await Promise.all(
      roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
    );
  });

  it.skipIf(process.platform !== "darwin" && process.platform !== "win32")(
    "reports a record that changes under the Library",
    async () => {
      const root = await mkdtemp(join(tmpdir(), "pond-watch-"));
      roots.push(root);
      await mkdir(join(root, "items", "abc.info"), { recursive: true });
      const seen = new Set<string>();
      const stop = startLibraryWatch({
        root,
        platform: process.platform,
        apply: async (changes) => {
          for (const id of changes.saves) seen.add(id);
        },
        poll: async () => {},
      });
      try {
        await sleep(200);
        await writeFile(join(root, "items", "abc.info", "info.json"), "{}");
        await vi.waitFor(() => expect(seen.has("abc")).toBe(true), {
          timeout: 4000,
          interval: 100,
        });
      } finally {
        stop();
      }
    },
  );
});
