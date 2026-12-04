import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { partitionForAccount } from "./sync/accounts";
import { measureWebCache, trimWebCache } from "./web-cache";
import type { WebCacheSessions } from "./web-cache";

const ACCOUNT_PARTITION = partitionForAccount("01M6SG50T6DPYZDPX1XYS6M268");
const ACCOUNT_DIR = "Partitions/pond-acct-01m6sg50t6dpyzdpx1xys6m268";

let userData: string;

async function put(path: string, bytes: number): Promise<void> {
  const abs = join(userData, path);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, Buffer.alloc(bytes));
}

async function wipe(dirs: Array<string>): Promise<void> {
  await Promise.all(
    dirs.map((dir) =>
      rm(join(userData, dir), { recursive: true, force: true }),
    ),
  );
}

/** Clears what Electron's session calls clear: the cache folders, never Cookies or Local Storage. */
function fakeSessions(failing: ReadonlySet<string> = new Set()) {
  const calls: Array<string> = [];
  const sessions: WebCacheSessions = {
    async clearPartition(partition) {
      calls.push(partition);
      if (failing.has(partition)) throw new Error("session unavailable");
      /** Electron lowercases a partition's name for its folder. */
      const folder = encodeURIComponent(
        partition.replace(/^persist:/, "").toLowerCase(),
      );
      await wipe(
        ["Cache", "Code Cache", "Service Worker"].map((dir) =>
          join("Partitions", folder, dir),
        ),
      );
    },
    async clearHttpCache() {
      calls.push("http");
      await wipe(["Cache"]);
    },
    async clearReplayData() {
      calls.push("replay");
      await wipe([
        "IndexedDB/pond__replay_0.indexeddb.leveldb",
        "IndexedDB/pond__replay_0.indexeddb.blob",
      ]);
    },
  };
  return { sessions, calls };
}

beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), "pond-web-cache-"));
  await put(`${ACCOUNT_DIR}/Cache/Cache_Data/data_1`, 400);
  await put(`${ACCOUNT_DIR}/Code Cache/js/index`, 100);
  await put(`${ACCOUNT_DIR}/Service Worker/CacheStorage/a`, 100);
  await put(`${ACCOUNT_DIR}/Cookies`, 50);
  await put(`${ACCOUNT_DIR}/Local Storage/leveldb/000003.log`, 50);
  await put("Partitions/pond-scrapers/Cache/Cache_Data/data_1", 20);
  await put("Cache/Cache_Data/data_1", 300);
  await put("IndexedDB/pond__replay_0.indexeddb.leveldb/000005.ldb", 250);
  await put("IndexedDB/pond__replay_0.indexeddb.blob/1/00/1", 50);
  await put("IndexedDB/pond_app_0.indexeddb.leveldb/000005.ldb", 999);
  await put("Service Worker/CacheStorage/models/model.onnx", 999);
});

afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

describe("measureWebCache", () => {
  it("counts partition caches, the HTTP cache and replay data, but not sign-ins, app data or models", async () => {
    expect(await measureWebCache(userData)).toBe(600 + 20 + 300 + 300);
  });

  it("is zero when nothing has been cached yet", async () => {
    const empty = await mkdtemp(join(tmpdir(), "pond-web-cache-empty-"));
    try {
      expect(await measureWebCache(empty)).toBe(0);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe("trimWebCache", () => {
  it("clears only stores at or above the threshold and keeps Account sign-ins", async () => {
    const { sessions, calls } = fakeSessions();

    const result = await trimWebCache({
      userData,
      sessions,
      thresholdBytes: 300,
    });

    expect(calls).toEqual([ACCOUNT_PARTITION, "http", "replay"]);
    expect(result).toEqual({ cleared: 3, freedBytes: 600 + 300 + 300 });
    expect(existsSync(join(userData, `${ACCOUNT_DIR}/Cookies`))).toBe(true);
    expect(existsSync(join(userData, `${ACCOUNT_DIR}/Local Storage`))).toBe(
      true,
    );
    expect(
      existsSync(join(userData, "Partitions/pond-scrapers/Cache/Cache_Data")),
    ).toBe(true);
    expect(await measureWebCache(userData)).toBe(20);
  });

  it("clears every non-empty store at a zero threshold", async () => {
    const { sessions, calls } = fakeSessions();

    const result = await trimWebCache({
      userData,
      sessions,
      thresholdBytes: 0,
    });

    expect(calls).toEqual([
      ACCOUNT_PARTITION,
      "persist:pond-scrapers",
      "http",
      "replay",
    ]);
    expect(result.cleared).toBe(4);
    expect(await measureWebCache(userData)).toBe(0);
    const again = await trimWebCache({ userData, sessions, thresholdBytes: 0 });
    expect(again).toEqual({ cleared: 0, freedBytes: 0 });
  });

  it("clears an Account through the session Pond already has open for it", async () => {
    const { sessions, calls } = fakeSessions();

    await trimWebCache({ userData, sessions, thresholdBytes: 300 });

    /** A second session on the same folder fights the first for its database locks until the app runs out of memory. */
    expect(calls[0]).toBe(ACCOUNT_PARTITION);
  });

  it("keeps clearing the other stores when one session fails", async () => {
    const { sessions, calls } = fakeSessions(new Set([ACCOUNT_PARTITION]));

    const result = await trimWebCache({
      userData,
      sessions,
      thresholdBytes: 0,
    });

    expect(calls).toHaveLength(4);
    expect(result.cleared).toBe(3);
    expect(await measureWebCache(userData)).toBe(600);
  });
});
