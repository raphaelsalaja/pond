import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createMemoryRemote,
  createNodeFiles,
  createRemoteLibrary,
  createSyncEngine,
} from "@pond/sync";
import type { LibraryKeys, RemoteStore, StateStore } from "@pond/sync";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openSqliteStateStore } from "./state-store";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const FAST_KDF = { cost: 1024, blockSize: 8, parallelization: 1 };
const folders: Array<string> = [];

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

function folder(name: string): string {
  const path = mkdtempSync(join(tmpdir(), `pond-sync-${name}-`));
  folders.push(path);
  return path;
}

async function put(root: string, path: string, content: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function engine(
  root: string,
  remote: RemoteStore,
  keys: LibraryKeys,
  state: StateStore,
) {
  return createSyncEngine({
    remote,
    keys,
    state,
    files: createNodeFiles(root),
    deviceName: root,
    discoverEvery: 1,
  });
}

describe.skipIf(!nativeSqliteAvailable())("SQLite sync state", () => {
  it("keeps what's synced across restarts, so nothing goes out twice", async () => {
    const remote = createMemoryRemote();
    const { keys } = await createRemoteLibrary(
      remote,
      "library",
      "secret",
      FAST_KDF,
    );
    const a = folder("a");
    const b = folder("b");
    const dbs = folder("db");
    await put(a, "items/one.info/info.json", '{"schema":4}\n');
    await put(a, "items/one.info/note.md", "first");

    const first = openSqliteStateStore(join(dbs, "a.db"));
    await engine(a, remote, keys, first).sync();
    const device = first.getMeta("device");
    first.close();

    const reopened = openSqliteStateStore(join(dbs, "a.db"));
    expect(reopened.getMeta("device")).toBe(device);
    expect(reopened.getRecord("items/one.info/note.md")).toMatchObject({
      size: 5,
      deleted: false,
    });
    const puts = remote.counts.put;
    expect((await engine(a, remote, keys, reopened).sync()).sent).toBe(0);
    expect(remote.counts.put).toBe(puts);
    reopened.close();

    const other = openSqliteStateStore(join(dbs, "b.db"));
    await engine(b, remote, keys, other).sync();
    other.close();
    expect(readFileSync(join(b, "items/one.info/note.md"), "utf8")).toBe(
      "first",
    );
  });

  it("selects conflicts and current assignments affected by a catalog rename", () => {
    const state = openSqliteStateStore(":memory:");
    try {
      state.setHeads("items/a.info/info.json", ["a:1", "b:1"]);
      state.setHeads("items/b.info/info.json", ["a:2"]);
      state.putEntry({
        path: "items/b.info/info.json",
        version: { device: "a", counter: 2 },
        basedOn: [],
        size: 1,
        deleted: false,
        sha256: "ab",
        mtimeMs: 1,
        chunks: [],
        tagRefs: [null, { id: "t2", name: "sea" }],
      });
      expect(state.conflictedPaths?.()).toEqual(["items/a.info/info.json"]);
      expect(state.pathsWithTagIds?.(["t1"])).toEqual([]);
      expect(state.pathsWithTagIds?.(["t2"])).toEqual([
        "items/b.info/info.json",
      ]);
      state.setHeads("items/a.info/info.json", ["a:3"]);
      state.setHeads("items/b.info/info.json", ["a:4"]);
      expect(state.conflictedPaths?.()).toEqual([]);
      expect(state.pathsWithTagIds?.(["t2"])).toEqual([]);
    } finally {
      state.close();
    }
  });

  it("rolls back every write in a failed transaction", () => {
    const state = openSqliteStateStore(":memory:");
    expect(() =>
      state.transaction(() => {
        state.setCursor("device", 4);
        state.setHeads("a.json", ["device:4"]);
        throw new Error("stop");
      }),
    ).toThrow("stop");
    expect(state.getCursor("device")).toBe(0);
    expect(state.getHeads("a.json")).toEqual([]);
    state.close();
  });
});
