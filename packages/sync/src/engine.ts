import { createHash, randomBytes } from "node:crypto";
import { isJsonObject } from "@pond/schema/json";
import { tagKey } from "@pond/schema/label-name";
import { z } from "zod";
import {
  catalogRenames,
  indexCatalog,
  catalogAliases,
  tagId,
  resolveCatalogNames,
} from "./catalog-renames";
import type { LibraryKeys } from "./crypto";
import { chunkId, open, seal } from "./crypto";
import type { FileStat, LocalFiles } from "./files";
import { OutsideLibraryError, syncsByDefault } from "./files";
import type { Json } from "./merge";
import {
  formatJson,
  jsonEqual,
  mergeJson,
  mergeSaveTags,
  saveTags,
  parseJson,
  tagSpelling,
} from "./merge";
import type { Batch, Entry, Head, Snapshot, Version } from "./protocol";
import {
  BatchSchema,
  CHUNK_BYTES,
  HeadSchema,
  INLINE_BYTES,
  remoteKeys,
  SnapshotSchema,
  versionId,
} from "./protocol";
import type { RemoteStore } from "./remote";
import type { LocalRecord, StateStore } from "./state";
import {
  addEntry,
  commonAncestor,
  missingAncestors,
  sameHeads,
  sharedHeads,
  catalogHistory,
} from "./state";

export interface SyncEngineOptions {
  remote: RemoteStore;
  files: LocalFiles;
  state: StateStore;
  keys: LibraryKeys;
  /** Shown to other devices, such as in the name of a conflict copy. */
  deviceName: string;
  /** Files whose losing side of a conflict is kept beside them. Defaults to Markdown and plain text. */
  conflictCopy?: (path: string) => boolean;
  /** How many files or objects move at once. */
  concurrency?: number;
  /** Commits between snapshots of this device's state. */
  snapshotEvery?: number;
  /** Syncs between looks for devices that joined. */
  discoverEvery?: number;
  maxBatchEntries?: number;
  maxBatchBytes?: number;
  chunkBytes?: number;
  now?: () => number;
  /**
   * Identifies this computer. When it differs from the one the state was made on, as after
   * Migration Assistant copies it to a new Mac, this computer starts as a new device so two
   * computers never write one log.
   */
  machineId?: string;
  /** Called as files go out and come in, for showing how far a long sync has got. */
  onProgress?: (progress: SyncProgress) => void;
}

export interface SyncProgress {
  phase: "sending" | "receiving";
  done: number;
  total: number;
}

export interface SyncReport {
  /** Local changes sent, deletions included. */
  sent: number;
  /** Files written from other devices. */
  received: number;
  /** Files removed because another device deleted them. */
  removed: number;
  /** JSON files written as a merge of edits made on two devices. */
  merged: number;
  /** Conflict copies written. */
  conflicts: number;
  /** Files left alone because they changed here while the sync ran. They go out next time. */
  deferred: number;
}

export interface SyncEngine {
  readonly device: string;
  /** Sends local changes, then reads and applies other devices' changes. Calls made while one runs share it. */
  sync(): Promise<SyncReport>;
}

/** Thrown when a log or chunk the Library points to is missing from the bucket. */
export class MissingObjectError extends Error {
  constructor(key: string) {
    super(`The bucket is missing ${key}.`);
    this.name = "MissingObjectError";
  }
}

/** Thrown when a device's log doesn't chain to its head, as when an old object was restored into the bucket. */
export class BrokenLogError extends Error {
  /** The object that broke the chain, for logs. */
  readonly key: string;

  constructor(key: string) {
    super(
      "Some changes in the bucket are older than the ones after them, so Pond stopped reading them. Check whether the bucket was restored from an older copy.",
    );
    this.name = "BrokenLogError";
    this.key = key;
  }
}

/**
 * Thrown instead of sending a scan that deletes nearly every file, which is what a moved,
 * emptied or unmounted Library folder looks like. Nothing is sent while it stands.
 */
export class MassDeleteError extends Error {
  readonly count: number;
  constructor(count: number) {
    super(
      `Pond stopped before deleting ${count} files from every device, nearly the whole Library. Check that the Library folder is where Pond expects it.`,
    );
    this.name = "MassDeleteError";
    this.count = count;
  }
}

/** A scan this large that deletes at least `MASS_DELETE_SHARE` of the Library's files is held. */
const MASS_DELETE_MIN = 20;
const MASS_DELETE_SHARE = 0.9;

/** Errors from a path that's a file on one device and a folder on another. That path waits; the rest syncs. */
const CLASH_CODES = new Set(["EISDIR", "ENOTDIR", "EEXIST", "ENOTEMPTY"]);

function isFileFolderClash(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    "code" in cause &&
    CLASH_CODES.has(String(cause.code))
  );
}

/**
 * Whether the file on disk still holds what the record says, so it's safe to replace or remove.
 * Goes by content, since an edit can leave the size and modified time as they were.
 */
function isClean(record: LocalRecord | null, localSha: string | null): boolean {
  if (!record || record.deleted) return localSha === null;
  return localSha === record.sha256;
}

/** How far apart two edits can be and still get one modified time. FAT32 keeps even seconds. */
const COARSEST_TIMESTAMP_MS = 2000;

/** Recorded in place of a modified time that can't be trusted. No file has it, so the next scan reads the file. */
const UNTRUSTED_MTIME = Number.MIN_SAFE_INTEGER;

/** The modified time to record for a file read at `readAt`. A later edit could still get a time this recent. */
function trustedMtime(mtimeMs: number, readAt: number): number {
  return Math.abs(readAt - mtimeMs) <= COARSEST_TIMESTAMP_MS
    ? UNTRUSTED_MTIME
    : mtimeMs;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const TEXT_EXTENSIONS = /\.(?:md|markdown|txt)$/i;
const BATCH_WINDOW = 32;

function parseVersion(id: string): Version {
  const split = id.lastIndexOf(":");
  return { device: id.slice(0, split), counter: Number(id.slice(split + 1)) };
}

/** Newest first: later mtime, then the higher device id, then the higher counter. Every device orders the same way. */
function compareNewest(
  a: Pick<Entry, "mtimeMs" | "version">,
  b: Pick<Entry, "mtimeMs" | "version">,
): number {
  if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
  if (a.version.device !== b.version.device) {
    return a.version.device < b.version.device ? 1 : -1;
  }
  return b.version.counter - a.version.counter;
}

function isSaveInfo(path: string): boolean {
  return /^(?:items|trash)\/[^/]+\.info\/info\.json$/.test(path);
}

/**
 * Files Pond reads a Save or the Library from. They're written after everything else that changed,
 * so the app never sees a record before the files it points to.
 */
function isRecordFile(path: string): boolean {
  return (
    path === "organization.json" ||
    path === "metadata.json" ||
    path.endsWith("/info.json")
  );
}

/** Rejects paths that could land outside the Library or in a hidden folder. */
function isSafePath(path: string): boolean {
  return syncsByDefault(path) && !/[\\\0]/.test(path);
}

async function mapLimit<T, R>(
  items: Array<T>,
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<Array<R>> {
  const results = new Array<R>(items.length);
  /** Workers share one iterator, so each item is taken exactly once. */
  const queue = items.entries();
  const worker = async () => {
    for (const [index, item] of queue) results[index] = await run(item);
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

const DevicesSchema = z.array(z.string());

function encode(value: Batch | Head | Snapshot): Uint8Array {
  return new Uint8Array(Buffer.from(JSON.stringify(value), "utf8"));
}

async function* single(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

/** What a path should hold: one version's content, merged bytes, or nothing. */
interface Target {
  deleted: boolean;
  sha256: string;
  entry: Entry | null;
  bytes: Uint8Array | null;
  /** Entries whose content loses the conflict and is kept as a copy. */
  losers: Array<Entry>;
  merged: boolean;
}

function entryTarget(
  entry: Entry,
  losers: Array<Entry>,
  merged: boolean,
): Target {
  return {
    deleted: false,
    sha256: entry.sha256,
    entry,
    bytes: null,
    losers,
    merged,
  };
}

function mergedTarget(merged: Json): Target {
  const bytes = new Uint8Array(Buffer.from(formatJson(merged), "utf8"));
  return {
    deleted: false,
    sha256: sha256Hex(bytes),
    entry: null,
    bytes,
    losers: [],
    merged: true,
  };
}

function distinct(list: Array<string>, key: (name: string) => string) {
  return new Set(list.map(key)).size;
}

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { remote, files, state, keys } = options;
  const concurrency = options.concurrency ?? 8;
  const snapshotEvery = options.snapshotEvery ?? 256;
  const discoverEvery = options.discoverEvery ?? 10;
  const maxBatchEntries = options.maxBatchEntries ?? 1000;
  const maxBatchBytes = options.maxBatchBytes ?? 2 * 1024 * 1024;
  const chunkBytes = options.chunkBytes ?? CHUNK_BYTES;
  const now = options.now ?? Date.now;
  const progress = (
    phase: SyncProgress["phase"],
    done: number,
    total: number,
  ) => options.onProgress?.({ phase, done, total });
  const conflictCopy =
    options.conflictCopy ?? ((path: string) => TEXT_EXTENSIONS.test(path));

  let device = state.getMeta("device");
  const machine = state.getMeta("machine");
  if (
    device &&
    options.machineId &&
    machine !== null &&
    machine !== options.machineId
  ) {
    /** Copied from another computer: keep what's known about the Library, but write as a new device. */
    state.transaction(() => {
      for (const key of ["counter", "snapshotSeq", "chain"]) {
        state.setMeta(key, "");
      }
    });
    device = null;
  }
  if (!device) {
    device = randomBytes(16).toString("hex");
    state.setMeta("device", device);
  }
  if (options.machineId) state.setMeta("machine", options.machineId);
  const self = device;
  state.setMeta(`name:${self}`, options.deviceName);
  let cycle = 0;
  let running: Promise<SyncReport> | null = null;

  async function readBox<T>(
    schema: z.ZodType<T>,
    key: string,
  ): Promise<{ value: T; hash: string } | null> {
    const box = await remote.get(key);
    if (!box) return null;
    const plain = open(keys.logSealKey, box, key);
    return {
      value: schema.parse(JSON.parse(Buffer.from(plain).toString("utf8"))),
      hash: sha256Hex(box),
    };
  }

  async function readSealed<T>(
    schema: z.ZodType<T>,
    key: string,
  ): Promise<T | null> {
    return (await readBox(schema, key))?.value ?? null;
  }

  /** Returns the hash of the sealed box, which the next batch and the head chain to. */
  async function writeSealed(
    key: string,
    value: Batch | Head | Snapshot,
  ): Promise<string> {
    const box = seal(keys.logSealKey, encode(value), key);
    await remote.put(key, box);
    return sha256Hex(box);
  }

  /** The hash of the last batch read from, or written by, a device. */
  const chainKey = (id: string) => (id === self ? "chain" : `chain:${id}`);

  function knownDevices(): Array<string> {
    const stored = state.getMeta("devices");
    return stored ? DevicesSchema.parse(JSON.parse(stored)) : [];
  }

  function deviceName(id: string): string {
    return state.getMeta(`name:${id}`) ?? id.slice(0, 6);
  }

  /**
   * Reads `log/<from>` through `log/<to>` of one device in windows, handing each batch to `apply`
   * in order. Each batch must name the hash of the one before it, starting from `chain`, and the
   * last must hash to `end`, so an old or swapped batch is refused before anything is applied.
   */
  async function readLog(
    id: string,
    from: number,
    to: number,
    chain: string,
    end: string,
    apply: (batch: Batch, hash: string) => void,
  ): Promise<void> {
    let previous = chain;
    for (let start = from; start <= to; start += BATCH_WINDOW) {
      const seqs: Array<number> = [];
      for (let seq = start; seq <= to && seq < start + BATCH_WINDOW; seq += 1)
        seqs.push(seq);
      const read = await mapLimit(seqs, concurrency, async (seq) => {
        const key = remoteKeys.batch(id, seq);
        const found = await readBox<Batch>(BatchSchema, key);
        if (!found) throw new MissingObjectError(key);
        return { ...found, key };
      });
      for (const { value, hash, key } of read) {
        if (value.prev !== previous || value.seq !== Number(key.slice(-10))) {
          throw new BrokenLogError(key);
        }
        previous = hash;
      }
      if (start + BATCH_WINDOW > to && previous !== end) {
        throw new BrokenLogError(remoteKeys.batch(id, to));
      }
      state.transaction(() => {
        for (const { value, hash } of read) apply(value, hash);
      });
    }
  }

  function taker(id: string, changed: Set<string>) {
    return (entry: Entry) => {
      if (!isSafePath(entry.path) || entry.version.device !== id) return;
      if (addEntry(state, entry)) changed.add(entry.path);
      if (id === self) {
        const counter = Number(state.getMeta("counter") || "0");
        if (entry.version.counter > counter) {
          state.setMeta("counter", String(entry.version.counter));
        }
      }
    };
  }

  /** Reads a device's log from `cursor` up to `head`, and returns the paths whose heads moved. */
  async function readDevice(id: string, head: Head): Promise<Set<string>> {
    const changed = new Set<string>();
    const take = taker(id, changed);
    let cursor = state.getCursor(id);
    let chain = state.getMeta(chainKey(id)) ?? "";
    state.setMeta(`name:${id}`, head.deviceName);
    if (cursor === 0 && head.snapshotSeq > 0) {
      const key = remoteKeys.snapshot(id);
      const snapshot = await readSealed<Snapshot>(SnapshotSchema, key);
      if (snapshot && snapshot.seq === head.snapshotSeq) {
        if (snapshot.seq === head.seq && snapshot.last !== head.last) {
          throw new BrokenLogError(key);
        }
        state.transaction(() => {
          for (const entry of snapshot.entries) take(entry);
          state.setCursor(id, snapshot.seq);
          state.setMeta(chainKey(id), snapshot.last);
          state.setMeta(`skipped:${id}`, String(snapshot.seq));
          state.setMeta(`skippedChain:${id}`, snapshot.last);
        });
        cursor = snapshot.seq;
        chain = snapshot.last;
      }
    }
    await readLog(id, cursor + 1, head.seq, chain, head.last, (batch, hash) => {
      for (const entry of batch.entries) take(entry);
      state.setCursor(id, batch.seq);
      state.setMeta(chainKey(id), hash);
    });
    return changed;
  }

  /**
   * A snapshot holds only a device's current entries, so a device that started from
   * one may not know the version two conflicting edits were built on, and would merge
   * them differently from devices that read the whole log. When a conflict names such
   * a version, read the log the snapshot let this device skip.
   */
  async function backfill(paths: Iterable<string>): Promise<void> {
    const conflicted = [...paths].filter(
      (path) => state.getHeads(path).length > 1,
    );
    if (conflicted.some(isSaveInfo)) conflicted.push("tags.json");
    for (;;) {
      const heads = conflicted.flatMap((path) => state.getHeads(path));
      const devices = new Set(
        missingAncestors(state, heads)
          .map((id) => parseVersion(id).device)
          .filter((id) => Number(state.getMeta(`skipped:${id}`) ?? "0") > 0),
      );
      if (devices.size === 0) return;
      for (const id of devices) {
        const skipped = Number(state.getMeta(`skipped:${id}`) ?? "0");
        const take = taker(id, new Set());
        await readLog(
          id,
          1,
          skipped,
          "",
          state.getMeta(`skippedChain:${id}`) ?? "",
          (batch) => {
            for (const entry of batch.entries) take(entry);
          },
        );
        state.setMeta(`skipped:${id}`, "0");
      }
    }
  }

  async function readHead(id: string): Promise<Head | null> {
    return readSealed<Head>(HeadSchema, remoteKeys.head(id));
  }

  /** Picks up batches this device committed but didn't record, such as when Pond quit mid-sync. */
  async function recoverOwn(): Promise<Set<string>> {
    const head = await readHead(self);
    if (!head || head.seq <= state.getCursor(self)) return new Set();
    return readDevice(self, head);
  }

  async function pull(): Promise<Set<string>> {
    if (cycle % discoverEvery === 0) {
      const found = await remote.listFolders(remoteKeys.devices);
      const devices = [...new Set([...knownDevices(), ...found])].sort();
      state.setMeta("devices", JSON.stringify(devices));
    }
    const changed = new Set<string>();
    for (const id of knownDevices()) {
      if (id === self) continue;
      const head = await readHead(id);
      if (!head || head.seq <= state.getCursor(id)) continue;
      for (const path of await readDevice(id, head)) changed.add(path);
    }
    return changed;
  }

  /** Chunks on their way up. Two files with the same content share one upload. */
  const uploading = new Map<string, Promise<void>>();

  async function uploadChunk(id: string, data: Uint8Array): Promise<void> {
    if (state.hasChunk(id)) return;
    const pending = uploading.get(id);
    if (pending) return pending;
    const upload = (async () => {
      const key = remoteKeys.chunk(id);
      if (!(await remote.exists(key))) {
        await remote.put(key, seal(keys.chunkSealKey, data, key));
      }
      state.addChunk(id);
    })().finally(() => uploading.delete(id));
    uploading.set(id, upload);
    return upload;
  }

  /** Hashes a file and uploads its chunks. Null when the file changed while it was read. */
  async function prepareFile(
    path: string,
    size: number,
  ): Promise<Pick<Entry, "sha256" | "chunks" | "inline"> | null> {
    const hash = createHash("sha256");
    if (size <= INLINE_BYTES) {
      const data = await files.read(path, 0, size);
      if (data.byteLength !== size) return null;
      return {
        sha256: hash.update(data).digest("hex"),
        chunks: [],
        inline: Buffer.from(data).toString("base64"),
      };
    }
    const chunks: Array<string> = [];
    for (let offset = 0; offset < size; offset += chunkBytes) {
      const length = Math.min(chunkBytes, size - offset);
      const part = await files.read(path, offset, length);
      if (part.byteLength !== length) return null;
      hash.update(part);
      const id = chunkId(keys, part);
      await uploadChunk(id, part);
      chunks.push(id);
    }
    return { sha256: hash.digest("hex"), chunks };
  }

  async function hashLocal(path: string, size: number): Promise<string> {
    const hash = createHash("sha256");
    for (let offset = 0; offset < size; offset += chunkBytes) {
      hash.update(
        await files.read(path, offset, Math.min(chunkBytes, size - offset)),
      );
    }
    return hash.digest("hex");
  }

  /** When this sync read each file it's sending. */
  const readTimes = new Map<string, number>();

  function sentMtime(entry: Entry): number {
    return trustedMtime(entry.mtimeMs, readTimes.get(entry.path) ?? now());
  }

  /** Finds what changed in the Library since the last sync and uploads its content. Versions are assigned at commit. */
  async function scan(): Promise<Array<Entry>> {
    readTimes.clear();
    const changes: Array<Entry> = [];
    const seen = new Set<string>();
    const candidates: Array<{ path: string } & FileStat> = [];
    /** The size matches but the time doesn't, or can't be trusted, so only the content can tell. */
    const unsure: Array<{ path: string } & FileStat> = [];
    for await (const file of files.walk()) {
      if (!isSafePath(file.path)) continue;
      seen.add(file.path);
      const record = state.getRecord(file.path);
      if (!record || record.deleted || record.size !== file.size) {
        candidates.push(file);
      } else if (record.mtimeMs !== file.mtimeMs) {
        unsure.push(file);
      }
    }
    /**
     * A file this device tracked and no longer sees was deleted here. A path the Library no
     * longer includes wasn't, so it stays as it is on other devices.
     */
    let live = 0;
    for (const path of state.recordPaths()) {
      const record = state.getRecord(path);
      if (!record || record.deleted || !files.includes(path)) continue;
      live += 1;
      if (seen.has(path)) continue;
      changes.push({
        path,
        version: { device: self, counter: 0 },
        basedOn: record.heads.map(parseVersion),
        deleted: true,
        size: 0,
        mtimeMs: now(),
        sha256: "",
        chunks: [],
      });
    }
    if (
      changes.length >= MASS_DELETE_MIN &&
      changes.length >= live * MASS_DELETE_SHARE
    ) {
      throw new MassDeleteError(changes.length);
    }
    await mapLimit(unsure, concurrency, async (file) => {
      const readAt = now();
      const sha256 = await hashLocal(file.path, file.size);
      const record = state.getRecord(file.path);
      if (record?.sha256 !== sha256) {
        candidates.push(file);
        return;
      }
      state.setRecord(file.path, {
        ...record,
        mtimeMs: trustedMtime(file.mtimeMs, readAt),
      });
    });
    let scanned = 0;
    if (candidates.length > 0) progress("sending", 0, candidates.length);
    await mapLimit(candidates, concurrency, async (file) => {
      readTimes.set(file.path, now());
      const prepared = await prepareFile(file.path, file.size).finally(() => {
        scanned += 1;
        progress("sending", scanned, candidates.length);
      });
      const after = await files.stat(file.path);
      if (
        !prepared ||
        !after ||
        after.size !== file.size ||
        after.mtimeMs !== file.mtimeMs
      ) {
        return;
      }
      const record = state.getRecord(file.path);
      changes.push({
        path: file.path,
        version: { device: self, counter: 0 },
        basedOn: (record?.heads ?? []).map(parseVersion),
        deleted: false,
        size: file.size,
        mtimeMs: file.mtimeMs,
        ...prepared,
      });
    });
    await recordTagIdentities(changes);
    return changes
      .filter(needsUpload)
      .sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /** The same bytes can mean a new removal, or a different tag assigned under a reused name. */
  function needsUpload(change: Entry) {
    if (change.deleted) return true;
    const parents = change.basedOn.map(versionId);
    const same = state
      .getHeads(change.path)
      .map((id) => state.getEntry(id))
      .find(
        (entry) =>
          entry &&
          !entry.deleted &&
          entry.sha256 === change.sha256 &&
          (!parents.length ||
            (sameHeads(entry.basedOn.map(versionId).sort(), parents) &&
              !change.tagRefs?.some((ref, index) => {
                const other = entry.tagRefs?.[index];
                return ref && other && ref.id !== other.id;
              }))),
      );
    if (!same) return true;
    state.setRecord(change.path, {
      size: change.size,
      mtimeMs: sentMtime(change),
      sha256: change.sha256,
      deleted: false,
      heads: [versionId(same.version)],
    });
    return false;
  }

  /** Reuse local bytes for chunked metadata unless the file changed since preparation. */
  async function preparedJson(entry: Entry): Promise<Json | null> {
    if (entry.inline !== undefined) return entryJson(entry);
    const bytes = await files.read(entry.path, 0, entry.size);
    if (sha256Hex(bytes) !== entry.sha256) return entryJson(entry);
    return parseJson(Buffer.from(bytes).toString("utf8"));
  }

  async function recordTagIdentities(changes: Array<Entry>) {
    const catalog = changes.find((entry) => entry.path === "tags.json");
    const saves = changes.filter(
      (entry) => !entry.deleted && isSaveInfo(entry.path),
    );
    if (catalog?.deleted || (!catalog && !saves.length)) return;

    /** Use the local catalog, before applying any other device's changes. */
    let current: Json;
    if (catalog) {
      current = await preparedJson(catalog);
      if (catalog.basedOn.length) {
        const previous = catalog.basedOn.flatMap(
          (version) => state.getEntry(versionId(version)) ?? [],
        );
        if (previous.length === catalog.basedOn.length) {
          const live = previous.filter((entry) => !entry.deleted);
          const renames = catalogRenames(await mergeLive(live), current);
          if (renames.length) catalog.tagRenames = renames;
        }
      }
    } else {
      const record = state.getRecord("tags.json");
      if (!record || record.deleted || !(await files.stat("tags.json"))) return;
      const bytes = await files.read("tags.json", 0, record.size);
      if (sha256Hex(bytes) !== record.sha256) return;
      current = parseJson(Buffer.from(bytes).toString("utf8"));
    }
    const index = indexCatalog(current);
    if (!index?.names.size) return;
    await mapLimit(saves, concurrency, async (entry) => {
      const tags = saveTags(await preparedJson(entry));
      if (!tags?.length) return;
      const refs = tags.map((tag) => {
        const id = tagId(index, tag);
        const name = id && index.names.get(id);
        return id && name ? { id, name } : null;
      });
      if (refs.some((ref) => ref !== null)) entry.tagRefs = refs;
    });
  }

  async function readCatalog(heads: Array<string>) {
    const live = heads
      .flatMap((id) => state.getEntry(id) ?? [])
      .filter((entry) => !entry.deleted);
    return indexCatalog(await mergeLive(live));
  }

  async function loadTagCatalog() {
    const index = await readCatalog(state.getHeads("tags.json"));
    if (!index) return undefined;
    const history = catalogHistory(state).sort(compareNewest);
    const aliases = catalogAliases(index, history);
    return { ...index, aliases };
  }

  let catalog: ReturnType<typeof loadTagCatalog> | undefined;
  function currentCatalog() {
    return (catalog ??= loadTagCatalog());
  }

  /** A Save's assignment and a rename can arrive in either order, even without a Save conflict. */
  async function projectTags(entry: Entry, value: Json) {
    const refs = entry.tagRefs;
    if (!refs || !isSaveInfo(entry.path) || !isJsonObject(value)) return value;
    const tags = saveTags(value);
    if (!tags || refs.length !== tags.length) return value;
    const index = await currentCatalog();
    if (!index) return value;
    const names = tags.map((name, i) => {
      const ref = refs[i];
      if (!ref) return name;
      const current = index.names.get(ref.id);
      return current && current !== ref.name ? current : name;
    });
    /** A Save can already hold variants such as Motion and motion. Only refuse to merge two names. */
    if (
      jsonEqual(tags, names) ||
      distinct(names, tagKey) < distinct(tags, tagKey) ||
      distinct(names, tagSpelling) < distinct(tags, tagSpelling)
    )
      return value;
    return { ...value, tags: names };
  }

  async function writeSnapshot(seq: number): Promise<void> {
    const entries: Array<Entry> = [];
    for (const path of state.headPaths()) {
      for (const id of state.getHeads(path)) {
        const entry = state.getEntry(id);
        if (entry?.version.device === self) entries.push(entry);
      }
    }
    await writeSealed(remoteKeys.snapshot(self), {
      device: self,
      seq,
      last: state.getMeta("chain") ?? "",
      entries,
    } satisfies Snapshot);
    state.setMeta("snapshotSeq", String(seq));
  }

  /** Commits local changes as batches. A batch only counts once the head points at it. */
  async function commit(changes: Array<Entry>): Promise<number> {
    let counter = Number(state.getMeta("counter") || "0");
    let sent = 0;
    while (sent < changes.length) {
      const batch: Array<Entry> = [];
      let bytes = 0;
      for (let index = sent; index < changes.length; index += 1) {
        const change = changes[index];
        if (!change) break;
        const size = JSON.stringify(change).length;
        if (
          batch.length > 0 &&
          (batch.length >= maxBatchEntries || bytes + size > maxBatchBytes)
        ) {
          break;
        }
        counter += 1;
        batch.push({ ...change, version: { device: self, counter } });
        bytes += size;
      }
      const seq = state.getCursor(self) + 1;
      const snapshotSeq = Number(state.getMeta("snapshotSeq") || "0");
      /**
       * If the head write fails after it landed, this device hasn't recorded `seq`. The next
       * sync reads its own head before scanning, so it never writes `seq` again.
       */
      const last = await writeSealed(remoteKeys.batch(self, seq), {
        device: self,
        deviceName: options.deviceName,
        seq,
        prev: state.getMeta("chain") ?? "",
        createdAt: new Date(now()).toISOString(),
        entries: batch,
      } satisfies Batch);
      await writeSealed(remoteKeys.head(self), {
        seq,
        last,
        snapshotSeq,
        deviceName: options.deviceName,
      } satisfies Head);
      state.transaction(() => {
        for (const entry of batch) {
          addEntry(state, entry);
          state.setRecord(entry.path, {
            size: entry.size,
            mtimeMs: sentMtime(entry),
            sha256: entry.sha256,
            deleted: entry.deleted,
            heads: [versionId(entry.version)],
          });
        }
        state.setCursor(self, seq);
        state.setMeta("chain", last);
        state.setMeta("counter", String(counter));
      });
      sent += batch.length;
      if (seq - snapshotSeq >= snapshotEvery) {
        await writeSnapshot(seq);
        await writeSealed(remoteKeys.head(self), {
          seq,
          last,
          snapshotSeq: seq,
          deviceName: options.deviceName,
        } satisfies Head);
      }
    }
    return sent;
  }

  async function* entryContent(entry: Entry): AsyncGenerator<Uint8Array> {
    if (entry.inline !== undefined) {
      yield new Uint8Array(Buffer.from(entry.inline, "base64"));
      return;
    }
    for (const id of entry.chunks) {
      const key = remoteKeys.chunk(id);
      const box = await remote.get(key);
      if (!box) throw new MissingObjectError(key);
      const part = open(keys.chunkSealKey, box, key);
      if (chunkId(keys, part) !== id) throw new MissingObjectError(key);
      yield part;
    }
  }

  async function entryBytes(entry: Entry): Promise<Uint8Array> {
    const parts: Array<Uint8Array> = [];
    for await (const part of entryContent(entry)) parts.push(part);
    return new Uint8Array(Buffer.concat(parts));
  }

  async function entryJson(entry: Entry): Promise<Json | null> {
    if (entry.deleted) return null;
    return parseJson(Buffer.from(await entryBytes(entry)).toString("utf8"));
  }

  /** Merges every live version of a JSON file, oldest first, so the newest edit wins where two touched the same value. */
  async function mergeLive(
    live: Array<Entry>,
    bases = new Map<string, Json>(),
  ): Promise<Json | null> {
    const oldestFirst = [...live].sort((a, b) => compareNewest(b, a));
    const [first, ...rest] = oldestFirst;
    const key = JSON.stringify(
      oldestFirst.map((entry) => versionId(entry.version)),
    );
    const cached = bases.get(key);
    if (cached !== undefined) return cached;
    if (!first) return null;
    let merged = await projectTags(first, await entryJson(first));
    if (merged === null) return null;
    const save = isSaveInfo(first.path);
    const folded = [versionId(first.version)];
    for (const entry of rest) {
      const theirs = await projectTags(entry, await entryJson(entry));
      if (theirs === null) return null;
      const id = versionId(entry.version);
      const baseId = folded
        .map((done) => commonAncestor(state, done, id))
        .find((found) => found !== null);
      const baseEntry = baseId ? state.getEntry(baseId) : null;
      const base = baseEntry
        ? await projectTags(baseEntry, await entryJson(baseEntry))
        : null;
      const left = save ? saveTags(merged) : undefined;
      const right = save ? saveTags(theirs) : undefined;
      const ours = merged;
      merged = mergeJson(base, ours, theirs, false);
      if (first.path === "tags.json" && baseEntry) {
        const shared = sharedHeads(state, folded, id);
        const changes = catalogHistory(state, shared, [...folded, id]).sort(
          compareNewest,
        );
        merged = resolveCatalogNames(merged, ours, theirs, changes);
      }
      if (left && right && !jsonEqual(left, right) && isJsonObject(merged)) {
        const shared = sharedHeads(state, folded, id);
        const [only] = shared;
        const prior =
          shared.length === 1 && only && versionId(only.version) === baseId
            ? base
            : await mergeLive(shared, bases);
        const tags = mergeSaveTags(
          isJsonObject(prior) ? prior.tags : undefined,
          left,
          right,
          shared.length ? (await currentCatalog())?.aliases : undefined,
          shared.length === 1
            ? only?.tagRefs?.map((ref) => ref?.id ?? null)
            : undefined,
        );
        if (tags) merged = { ...merged, tags };
      }
      folded.push(id);
    }
    bases.set(key, merged);
    return merged;
  }

  async function resolve(path: string, heads: Array<string>): Promise<Target> {
    const entries = heads.flatMap((id) => state.getEntry(id) ?? []);
    /** An edit beats a delete, so a file only goes when every side deleted it. */
    const live = entries.filter((entry) => !entry.deleted).sort(compareNewest);
    const [winner] = live;
    if (!winner) {
      return {
        deleted: true,
        sha256: "",
        entry: null,
        bytes: null,
        losers: [],
        merged: false,
      };
    }
    const contents = new Set(live.map((entry) => entry.sha256));
    if (contents.size === 1) {
      if (!isSaveInfo(path) || !live.some((entry) => entry.tagRefs))
        return entryTarget(winner, [], false);
      if (
        live.every((entry) =>
          jsonEqual(entry.tagRefs ?? [], winner.tagRefs ?? []),
        )
      ) {
        const bytes = await entryBytes(winner);
        const value = parseJson(Buffer.from(bytes).toString("utf8"));
        const projected = await projectTags(winner, value);
        if (value === projected)
          return { ...entryTarget(winner, [], false), bytes, entry: null };
        return mergedTarget(projected);
      }
    }
    if (path.endsWith(".json")) {
      const merged = await mergeLive(live);
      if (merged !== null) {
        for (const entry of live) {
          if (jsonEqual(merged, await entryJson(entry)))
            return entryTarget(entry, [], true);
        }
        return mergedTarget(merged);
      }
    }
    const losers: Array<Entry> = [];
    const kept = new Set([winner.sha256]);
    for (const entry of live) {
      if (kept.has(entry.sha256)) continue;
      kept.add(entry.sha256);
      losers.push(entry);
    }
    return entryTarget(winner, conflictCopy(path) ? losers : [], false);
  }

  /** Writes `note (conflict from Studio Mac).md` beside the file, unless that exact copy is there already. */
  async function writeConflictCopy(
    path: string,
    loser: Entry,
  ): Promise<boolean> {
    const slash = path.lastIndexOf("/");
    const folder = path.slice(0, slash + 1);
    const name = path.slice(slash + 1);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : "";
    const from = deviceName(loser.version.device).replaceAll(
      /[/\\:*?"<>|]/g,
      "-",
    );
    for (let attempt = 1; attempt <= 20; attempt += 1) {
      const suffix = attempt === 1 ? "" : ` ${attempt}`;
      const copy = `${folder}${stem} (conflict from ${from}${suffix})${extension}`;
      const existing = await files.stat(copy);
      if (!existing) {
        return (await files.write(copy, entryContent(loser), null)) !== null;
      }
      if ((await hashLocal(copy, existing.size)) === loser.sha256) return false;
    }
    return false;
  }

  /** Whether any current version of a path holds a file. */
  function isLive(path: string): boolean {
    return state
      .getHeads(path)
      .some((id) => state.getEntry(id)?.deleted === false);
  }

  async function applyPath(
    path: string,
    report: SyncReport,
    refreshTags: boolean,
  ): Promise<void> {
    if (!files.includes(path)) return;
    const heads = state.getHeads(path);
    const record = state.getRecord(path);
    if (heads.length === 0) return;
    if (!refreshTags && record && sameHeads(heads, record.heads)) return;
    const target = await resolve(path, heads);
    let local = await files.stat(path);
    let known = record;
    /**
     * On a case-insensitive disk, `note.md` finds `Note.md`. When that's the other spelling of a
     * renamed file, it's this path's file; when both spellings are live, the two can't share one
     * folder here, so this path waits rather than overwrite the other.
     */
    const spelled = local ? await files.spelling(path) : null;
    if (spelled && spelled !== path) {
      if (target.deleted) {
        settle(null);
        return;
      }
      if (isLive(spelled)) {
        report.deferred += 1;
        return;
      }
      await files.rename(spelled, path);
      local = await files.stat(path);
      known = state.getRecord(spelled);
    }
    const readAt = now();
    const localSha = local ? await hashLocal(path, local.size) : null;
    const clean = isClean(known, localSha);

    function settle(stat: FileStat | null) {
      state.setRecord(path, {
        size: stat?.size ?? 0,
        mtimeMs: stat?.mtimeMs ?? 0,
        sha256: target.sha256,
        deleted: target.deleted,
        heads,
      });
    }

    /** Leaves an edit made here in place, and has the next scan read it even if its time looks unchanged. */
    function defer() {
      report.deferred += 1;
      if (record && !record.deleted)
        state.setRecord(path, { ...record, mtimeMs: UNTRUSTED_MTIME });
    }

    if (target.deleted) {
      if (!local) {
        settle(null);
      } else if (clean) {
        await files.remove(path);
        settle(null);
        report.removed += 1;
      } else {
        defer();
      }
      return;
    }

    if (local && localSha === target.sha256) {
      settle({ ...local, mtimeMs: trustedMtime(local.mtimeMs, readAt) });
    } else if (!clean) {
      defer();
      return;
    } else {
      const content = target.bytes
        ? single(target.bytes)
        : target.entry
          ? entryContent(target.entry)
          : single(new Uint8Array(0));
      const written = await files.write(
        path,
        content,
        local && localSha ? { ...local, sha256: localSha } : null,
      );
      if (!written) {
        /** Edited here while it downloaded. The edit goes out next sync. */
        defer();
        return;
      }
      settle({ ...written, mtimeMs: UNTRUSTED_MTIME });
      if (target.merged) report.merged += 1;
      else report.received += 1;
    }
    for (const loser of target.losers) {
      if (await writeConflictCopy(path, loser)) report.conflicts += 1;
    }
  }

  /** Paths that fold to one name on a case-insensitive disk are applied one at a time. */
  const folding = new Map<string, Promise<void>>();
  function applyFolded(
    path: string,
    report: SyncReport,
    refreshTags: boolean,
  ): Promise<void> {
    const key = path.toLowerCase();
    const next = (folding.get(key) ?? Promise.resolve())
      .then(() => applyPath(path, report, refreshTags))
      .catch((cause: unknown) => {
        if (
          !isFileFolderClash(cause) &&
          !(cause instanceof OutsideLibraryError)
        ) {
          throw cause;
        }
        report.deferred += 1;
      });
    const settled = next.catch(() => undefined);
    folding.set(key, settled);
    void settled.then(() => {
      if (folding.get(key) === settled) folding.delete(key);
    });
    return next;
  }

  async function run(): Promise<SyncReport> {
    const report: SyncReport = {
      sent: 0,
      received: 0,
      removed: 0,
      merged: 0,
      conflicts: 0,
      deferred: 0,
    };
    const priorCatalog = state.getRecord("tags.json")?.heads ?? [];
    const changed = new Set<string>();
    /** Every sync, so a head that landed while its write reported failure is never written twice. */
    for (const path of await recoverOwn()) changed.add(path);
    if (cycle === 0) {
      for (const path of state.headPaths()) changed.add(path);
    }
    /** Reading first lets the scan recognize files another device already sent. */
    for (const path of await pull()) changed.add(path);
    const changes = await scan();
    report.sent = await commit(changes);
    /** An edit deferred last time now conflicts with the change it was deferred for. */
    for (const { path } of changes) {
      if (state.getHeads(path).length > 1) changed.add(path);
    }
    catalog = undefined;
    const refresh = new Set<string>();
    const catalogChanged = !sameHeads(
      priorCatalog,
      state.getHeads("tags.json"),
    );
    if (catalogChanged) {
      const conflicts =
        state.conflictedPaths?.() ??
        state.headPaths().filter((path) => state.getHeads(path).length > 1);
      for (const path of conflicts) {
        if (isSaveInfo(path)) refresh.add(path);
      }
    }
    await backfill([...changed, ...refresh]);
    if (catalogChanged) {
      const before = (await readCatalog(priorCatalog))?.names;
      const after = (await currentCatalog())?.names;
      const ids = new Set([
        ...(before?.keys() ?? []),
        ...(after?.keys() ?? []),
      ]);
      for (const id of ids) {
        if (before?.get(id) === after?.get(id)) ids.delete(id);
      }
      if (ids.size) {
        const paths =
          state.pathsWithTagIds?.([...ids]) ??
          state.headPaths().filter((path) => {
            if (!isSaveInfo(path)) return false;
            const heads = state.getHeads(path);
            return heads.some((head) =>
              state
                .getEntry(head)
                ?.tagRefs?.some((ref) => ref && ids.has(ref.id)),
            );
          });
        /** Initial uploads already used this catalog. Don't download every Save again. */
        const uploaded =
          !priorCatalog.length &&
          state.getHeads("tags.json").length === 1 &&
          changes.some((entry) => entry.path === "tags.json")
            ? new Set(changes.map((entry) => entry.path))
            : undefined;
        for (const path of paths) {
          if (isSaveInfo(path) && !uploaded?.has(path)) refresh.add(path);
        }
      }
    }
    for (const path of refresh) changed.add(path);
    const files: Array<string> = [];
    const records: Array<string> = [];
    for (const path of [...changed].sort()) {
      (isRecordFile(path) ? records : files).push(path);
    }
    let applied = 0;
    const total = changed.size;
    const apply = async (path: string) => {
      await applyFolded(path, report, refresh.has(path));
      applied += 1;
      progress("receiving", applied, total);
    };
    if (total > 0) progress("receiving", 0, total);
    await mapLimit(files, concurrency, apply);
    await mapLimit(records, concurrency, apply);
    cycle += 1;
    return report;
  }

  return {
    device: self,
    sync() {
      running ??= run().finally(() => {
        running = null;
      });
      return running;
    },
  };
}
