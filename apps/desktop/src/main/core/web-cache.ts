import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { session } from "electron";
import log from "electron-log/main.js";
import { measureDirectory } from "./storage-stats";
import { accountIdForPartition, partitionForAccount } from "./sync/accounts";

const MIB = 1024 * 1024;

/** A store this size or larger is cleared by the daily trim; smaller ones keep their warm cache. */
export const WEB_CACHE_TRIM_BYTES = 256 * MIB;

/** Chromium's HTTP cache, compiled scripts and site service workers. Cookies and Local Storage sit beside them and are never measured or cleared. */
const PARTITION_CACHE_DIRS = ["Cache", "Code Cache", "Service Worker"];

const REPLAY_ORIGIN = "pond://_replay";
/** Chromium names the replay origin's IndexedDB folders `pond__replay_0.indexeddb.*`. */
const REPLAY_INDEXED_DB_PREFIX = "pond__replay_";

type WebCacheStore =
  | { kind: "partition"; partition: string; dirs: Array<string> }
  | { kind: "http"; dirs: Array<string> }
  | { kind: "replay"; dirs: Array<string> };

/** Clears one store through its Electron session, which never touches the files of a session that is open. */
export interface WebCacheSessions {
  clearPartition(partition: string): Promise<void>;
  clearHttpCache(): Promise<void>;
  clearReplayData(): Promise<void>;
}

export const electronWebCacheSessions: WebCacheSessions = {
  async clearPartition(partition) {
    const ses = session.fromPartition(partition);
    await ses.clearCache();
    await ses.clearCodeCaches({});
    await ses.clearStorageData({
      storages: ["serviceworkers", "cachestorage"],
    });
  },
  async clearHttpCache() {
    /** The app's own Cache Storage holds the on-device models, so only the HTTP cache goes. */
    await session.defaultSession.clearCache();
  },
  async clearReplayData() {
    await session.defaultSession.clearStorageData({
      origin: REPLAY_ORIGIN,
      storages: ["indexdb"],
    });
  },
};

async function listDirectory(dir: string): Promise<Array<string>> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

/**
 * Electron lowercases and percent-escapes a partition's name for its folder, but matches open sessions by the exact name.
 * Account ids are uppercase ULIDs, and a lowercase one would open a second session on the folder of the Account's own.
 */
function partitionFromFolder(name: string): string | null {
  try {
    const partition = `persist:${decodeURIComponent(name)}`;
    const accountId = accountIdForPartition(partition);
    return accountId ? partitionForAccount(accountId.toUpperCase()) : partition;
  } catch {
    return null;
  }
}

async function listWebCacheStores(
  userData: string,
): Promise<Array<WebCacheStore>> {
  const partitionsRoot = join(userData, "Partitions");
  const folders = await listDirectory(partitionsRoot);
  const partitions = folders.flatMap((folder): Array<WebCacheStore> => {
    const partition = partitionFromFolder(folder);
    if (!partition) return [];
    return [
      {
        kind: "partition",
        partition,
        dirs: PARTITION_CACHE_DIRS.map((dir) =>
          join(partitionsRoot, folder, dir),
        ),
      },
    ];
  });
  const indexedDbRoot = join(userData, "IndexedDB");
  const replay = (await listDirectory(indexedDbRoot))
    .filter((name) => name.startsWith(REPLAY_INDEXED_DB_PREFIX))
    .map((name) => join(indexedDbRoot, name));
  return [
    ...partitions,
    { kind: "http", dirs: [join(userData, "Cache")] },
    { kind: "replay", dirs: replay },
  ];
}

async function storeBytes(store: WebCacheStore): Promise<number> {
  const sizes = await Promise.all(store.dirs.map(measureDirectory));
  return sizes.reduce((sum, size) => sum + size, 0);
}

function clearStore(
  store: WebCacheStore,
  sessions: WebCacheSessions,
): Promise<void> {
  switch (store.kind) {
    case "partition":
      return sessions.clearPartition(store.partition);
    case "http":
      return sessions.clearHttpCache();
    case "replay":
      return sessions.clearReplayData();
  }
}

/** Bytes held by sign-in window caches, the app's HTTP cache, and archive replay data. */
export async function measureWebCache(userData: string): Promise<number> {
  const stores = await listWebCacheStores(userData);
  const sizes = await Promise.all(stores.map(storeBytes));
  return sizes.reduce((sum, size) => sum + size, 0);
}

/**
 * Clears every store holding at least `thresholdBytes`; pass 0 to clear them all.
 * @returns The bytes the cleared stores held before clearing.
 */
export async function trimWebCache(input: {
  userData: string;
  sessions: WebCacheSessions;
  thresholdBytes: number;
}): Promise<{ cleared: number; freedBytes: number }> {
  const stores = await listWebCacheStores(input.userData);
  let cleared = 0;
  let freedBytes = 0;
  for (const store of stores) {
    const before = await storeBytes(store);
    if (before === 0 || before < input.thresholdBytes) continue;
    try {
      await clearStore(store, input.sessions);
    } catch (error) {
      log.warn("[pond web-cache] clear failed", store.kind, error);
      continue;
    }
    const after = await storeBytes(store);
    cleared += 1;
    freedBytes += Math.max(0, before - after);
  }
  return { cleared, freedBytes };
}
