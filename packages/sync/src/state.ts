import type { Entry, TagRename, Version } from "./protocol";
import { versionId } from "./protocol";

/** What the file on disk was when this device last synced it. */
export interface LocalRecord {
  size: number;
  mtimeMs: number;
  /** Empty when deleted. */
  sha256: string;
  deleted: boolean;
  /** The version ids the file's content came from. */
  heads: Array<string>;
}

/**
 * Everything one device remembers about one synced Library. Calls are synchronous
 * so a SQLite store can run them inside one transaction.
 */
export interface StateStore {
  getMeta(key: string): string | null;
  setMeta(key: string, value: string): void;
  getRecord(path: string): LocalRecord | null;
  setRecord(path: string, record: LocalRecord): void;
  recordPaths(): Array<string>;
  getEntry(id: string): Entry | null;
  putEntry(entry: Entry): void;
  /** The newest versions of a path that no other version replaced. More than one means a conflict. */
  getHeads(path: string): Array<string>;
  setHeads(path: string, heads: Array<string>): void;
  headPaths(): Array<string>;
  /** Paths with multiple current versions, if the store can select them directly. */
  conflictedPaths?(): Array<string>;
  /** Paths whose sole current version references any of these tag IDs. */
  pathsWithTagIds?(ids: Array<string>): Array<string>;
  getCursor(device: string): number;
  setCursor(device: string, seq: number): void;
  hasChunk(id: string): boolean;
  addChunk(id: string): void;
  transaction<T>(run: () => T): T;
}

/** A `StateStore` held in memory, for tests and short-lived tools. */
export function createMemoryStateStore(): StateStore {
  const meta = new Map<string, string>();
  const records = new Map<string, LocalRecord>();
  const entries = new Map<string, Entry>();
  const heads = new Map<string, Array<string>>();
  const cursors = new Map<string, number>();
  const chunks = new Set<string>();
  return {
    getMeta: (key) => meta.get(key) ?? null,
    setMeta: (key, value) => void meta.set(key, value),
    getRecord: (path) => records.get(path) ?? null,
    setRecord: (path, record) => void records.set(path, record),
    recordPaths: () => [...records.keys()],
    getEntry: (id) => entries.get(id) ?? null,
    putEntry: (entry) => void entries.set(versionId(entry.version), entry),
    getHeads: (path) => heads.get(path) ?? [],
    setHeads: (path, next) => void heads.set(path, next),
    headPaths: () => [...heads.keys()],
    getCursor: (device) => cursors.get(device) ?? 0,
    setCursor: (device, seq) => void cursors.set(device, seq),
    hasChunk: (id) => chunks.has(id),
    addChunk: (id) => void chunks.add(id),
    transaction: (run) => run(),
  };
}

/** Every version `descendant` was built on, nearest first, including itself. */
function* ancestry(state: StateStore, descendant: string): Generator<string> {
  const seen = new Set<string>();
  const queue = [descendant];
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    yield id;
    const entry = state.getEntry(id);
    if (entry) queue.push(...entry.basedOn.map(versionId));
  }
}

/**
 * Versions the ancestry of `ids` names but this device has no entry for, such as
 * history a device skipped by starting from another device's snapshot.
 */
export function missingAncestors(
  state: StateStore,
  ids: Array<string>,
): Array<string> {
  const missing = new Set<string>();
  for (const id of ids) {
    for (const found of ancestry(state, id)) {
      if (!state.getEntry(found)) missing.add(found);
    }
  }
  return [...missing].sort();
}

function isAncestor(
  state: StateStore,
  ancestor: string,
  descendant: string,
): boolean {
  if (ancestor === descendant) return false;
  for (const id of ancestry(state, descendant)) {
    if (id === ancestor) return true;
  }
  return false;
}

/** The nearest version both were built on, or null when they share none this device knows. */
export function commonAncestor(
  state: StateStore,
  a: string,
  b: string,
): string | null {
  const fromA = new Set(ancestry(state, a));
  for (const id of ancestry(state, b)) {
    if (fromA.has(id)) return id;
  }
  return null;
}

export function sharedHeads(
  state: StateStore,
  folded: Array<string>,
  next: string,
): Array<Entry> {
  const previous = new Set<string>();
  for (const head of folded) {
    for (const id of ancestry(state, head)) previous.add(id);
  }
  const shared: Array<Entry> = [];
  const replaced = new Set<string>();
  for (const id of ancestry(state, next)) {
    if (!previous.has(id)) continue;
    const entry = state.getEntry(id);
    if (!entry) continue;
    shared.push(entry);
    for (const parent of entry.basedOn) replaced.add(versionId(parent));
  }
  return shared.filter(
    (entry) => !entry.deleted && !replaced.has(versionId(entry.version)),
  );
}

export function catalogHistory(
  state: StateStore,
  shared: Array<Entry> = [],
  heads = state.getHeads("tags.json"),
) {
  const seen = new Set(shared.map((entry) => versionId(entry.version)));
  const changes: Array<TagRename & { version: Version; mtimeMs: number }> = [];
  const pending = [...heads];
  while (pending.length) {
    const id = pending.pop();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const entry = state.getEntry(id);
    if (!entry || entry.path !== "tags.json" || entry.deleted) continue;
    for (const rename of entry.tagRenames ?? []) {
      changes.push({
        ...rename,
        version: entry.version,
        mtimeMs: entry.mtimeMs,
      });
    }
    pending.push(...entry.basedOn.map(versionId));
  }
  return changes;
}

/**
 * Records an entry and moves its path's heads forward. Entries can arrive in any
 * order across devices; an entry older than a head is kept for history but never
 * becomes a head. Returns whether the heads changed.
 */
export function addEntry(state: StateStore, entry: Entry): boolean {
  const id = versionId(entry.version);
  if (state.getEntry(id)) return false;
  state.putEntry(entry);
  const current = state.getHeads(entry.path);
  const replaced = new Set(entry.basedOn.map(versionId));
  /** A late entry can link a head to one it was built on, so every candidate is checked against the others. */
  const candidates = current.every((head) => replaced.has(head))
    ? [id]
    : [...current, id];
  const next = candidates
    .filter(
      (head) => !candidates.some((other) => isAncestor(state, head, other)),
    )
    .sort();
  if (sameHeads(next, current)) return false;
  state.setHeads(entry.path, next);
  return true;
}

export function sameHeads(a: Array<string>, b: Array<string>): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
