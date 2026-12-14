/** Where a synced Library is kept: an S3-compatible bucket, Pond Sync, or memory in tests. */
export interface RemoteStore {
  /** Null when there's no object at `key`. */
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, body: Uint8Array): Promise<void>;
  exists(key: string): Promise<boolean>;
  /** The names of the folders directly under `prefix`, which ends in `/`. */
  listFolders(prefix: string): Promise<Array<string>>;
}

/**
 * A `RemoteStore` in memory. `failPuts` makes puts throw after `after` more succeed, to test a
 * sync cut off halfway. With `landed`, the failing puts are stored before they throw, as when a
 * write reaches the bucket but its reply is lost.
 */
export interface MemoryRemote extends RemoteStore {
  objects: Map<string, Uint8Array>;
  failPuts(count: number, after?: number, landed?: boolean): void;
  counts: { get: number; put: number; exists: number; list: number };
}

export function createMemoryRemote(): MemoryRemote {
  const objects = new Map<string, Uint8Array>();
  const counts = { get: 0, put: 0, exists: 0, list: 0 };
  let failing = 0;
  let passing = 0;
  let landing = false;
  return {
    objects,
    counts,
    failPuts(count, after = 0, landed = false) {
      failing = count;
      passing = after;
      landing = landed;
    },
    async get(key) {
      counts.get += 1;
      return objects.get(key) ?? null;
    },
    async put(key, body) {
      counts.put += 1;
      if (passing > 0) {
        passing -= 1;
      } else if (failing > 0) {
        failing -= 1;
        if (landing) objects.set(key, body.slice());
        throw new Error(`Put failed: ${key}`);
      }
      objects.set(key, body.slice());
    },
    async exists(key) {
      counts.exists += 1;
      return objects.has(key);
    },
    async listFolders(prefix) {
      counts.list += 1;
      const names = new Set<string>();
      for (const key of objects.keys()) {
        if (!key.startsWith(prefix)) continue;
        const [name, ...rest] = key.slice(prefix.length).split("/");
        if (name && rest.length > 0) names.add(name);
      }
      return [...names].sort();
    },
  };
}
