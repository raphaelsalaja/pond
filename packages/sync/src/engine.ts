import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { LibraryKeys } from "./crypto";
import { chunkId, open, seal } from "./crypto";
import type { FileStat, LocalFiles } from "./files";
import { syncsByDefault } from "./files";
import type { Json } from "./merge";
import { formatJson, jsonEqual, mergeJson, parseJson } from "./merge";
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
import type { StateStore } from "./state";
import { addEntry, commonAncestor, missingAncestors, sameHeads } from "./state";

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

const TEXT_EXTENSIONS = /\.(?:md|markdown|txt)$/i;
const BATCH_WINDOW = 32;

function parseVersion(id: string): Version {
  const split = id.lastIndexOf(":");
  return { device: id.slice(0, split), counter: Number(id.slice(split + 1)) };
}

/** Newest first: later mtime, then the higher device id, then the higher counter. Every device orders the same way. */
function compareNewest(a: Entry, b: Entry): number {
  if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
  if (a.version.device !== b.version.device) {
    return a.version.device < b.version.device ? 1 : -1;
  }
  return b.version.counter - a.version.counter;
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
  if (!device) {
    device = randomBytes(16).toString("hex");
    state.setMeta("device", device);
  }
  const self = device;
  state.setMeta(`name:${self}`, options.deviceName);
  let cycle = 0;
  let running: Promise<SyncReport> | null = null;

  async function readSealed<T>(
    schema: z.ZodType<T>,
    key: string,
  ): Promise<T | null> {
    const box = await remote.get(key);
    if (!box) return null;
    const plain = open(keys.logSealKey, box, key);
    return schema.parse(JSON.parse(Buffer.from(plain).toString("utf8")));
  }

  async function writeSealed(
    key: string,
    value: Batch | Head | Snapshot,
  ): Promise<void> {
    await remote.put(key, seal(keys.logSealKey, encode(value), key));
  }

  function knownDevices(): Array<string> {
    const stored = state.getMeta("devices");
    return stored ? DevicesSchema.parse(JSON.parse(stored)) : [];
  }

  function deviceName(id: string): string {
    return state.getMeta(`name:${id}`) ?? id.slice(0, 6);
  }

  /** Reads `log/<from>` through `log/<to>` of one device in windows, handing each batch to `apply` in order. */
  async function readLog(
    id: string,
    from: number,
    to: number,
    apply: (batch: Batch) => void,
  ): Promise<void> {
    for (let start = from; start <= to; start += BATCH_WINDOW) {
      const seqs: Array<number> = [];
      for (let seq = start; seq <= to && seq < start + BATCH_WINDOW; seq += 1)
        seqs.push(seq);
      const batches = await mapLimit(seqs, concurrency, async (seq) => {
        const key = remoteKeys.batch(id, seq);
        const batch = await readSealed<Batch>(BatchSchema, key);
        if (!batch) throw new MissingObjectError(key);
        return batch;
      });
      state.transaction(() => {
        for (const batch of batches) apply(batch);
      });
    }
  }

  function taker(id: string, changed: Set<string>) {
    return (entry: Entry) => {
      if (!isSafePath(entry.path) || entry.version.device !== id) return;
      if (addEntry(state, entry)) changed.add(entry.path);
      if (id === self) {
        const counter = Number(state.getMeta("counter") ?? "0");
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
    state.setMeta(`name:${id}`, head.deviceName);
    if (cursor === 0 && head.snapshotSeq > 0) {
      const key = remoteKeys.snapshot(id);
      const snapshot = await readSealed<Snapshot>(SnapshotSchema, key);
      if (snapshot && snapshot.seq === head.snapshotSeq) {
        state.transaction(() => {
          for (const entry of snapshot.entries) take(entry);
          state.setCursor(id, snapshot.seq);
          state.setMeta(`skipped:${id}`, String(snapshot.seq));
        });
        cursor = snapshot.seq;
      }
    }
    await readLog(id, cursor + 1, head.seq, (batch) => {
      for (const entry of batch.entries) take(entry);
      state.setCursor(id, batch.seq);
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
        await readLog(id, 1, skipped, (batch) => {
          for (const entry of batch.entries) take(entry);
        });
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
    await backfill(changed);
    return changed;
  }

  async function uploadChunk(id: string, data: Uint8Array): Promise<void> {
    if (state.hasChunk(id)) return;
    const key = remoteKeys.chunk(id);
    if (!(await remote.exists(key))) {
      await remote.put(key, seal(keys.chunkSealKey, data, key));
    }
    state.addChunk(id);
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

  /** Finds what changed in the Library since the last sync and uploads its content. Versions are assigned at commit. */
  async function scan(): Promise<Array<Entry>> {
    const changes: Array<Entry> = [];
    const seen = new Set<string>();
    const candidates: Array<{ path: string } & FileStat> = [];
    for await (const file of files.walk()) {
      seen.add(file.path);
      const record = state.getRecord(file.path);
      if (
        record &&
        !record.deleted &&
        record.size === file.size &&
        record.mtimeMs === file.mtimeMs
      ) {
        continue;
      }
      candidates.push(file);
    }
    let scanned = 0;
    if (candidates.length > 0) progress("sending", 0, candidates.length);
    await mapLimit(candidates, concurrency, async (file) => {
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
      if (record && !record.deleted && record.sha256 === prepared.sha256) {
        state.setRecord(file.path, { ...record, mtimeMs: file.mtimeMs });
        return;
      }
      const heads = state.getHeads(file.path);
      const same = heads
        .map((id) => state.getEntry(id))
        .find(
          (entry) =>
            entry && !entry.deleted && entry.sha256 === prepared.sha256,
        );
      if (same && !record) {
        /** Another device already sent this exact file, as when two computers shared one Library before syncing. */
        state.setRecord(file.path, {
          size: file.size,
          mtimeMs: file.mtimeMs,
          sha256: prepared.sha256,
          deleted: false,
          heads: [versionId(same.version)],
        });
        return;
      }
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
    for (const path of state.recordPaths()) {
      const record = state.getRecord(path);
      if (seen.has(path) || !record || record.deleted) continue;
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
    return changes.sort((a, b) => (a.path < b.path ? -1 : 1));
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
      entries,
    } satisfies Snapshot);
    state.setMeta("snapshotSeq", String(seq));
  }

  /** Commits local changes as batches. A batch only counts once the head points at it. */
  async function commit(changes: Array<Entry>): Promise<number> {
    let counter = Number(state.getMeta("counter") ?? "0");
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
      const snapshotSeq = Number(state.getMeta("snapshotSeq") ?? "0");
      await writeSealed(remoteKeys.batch(self, seq), {
        device: self,
        deviceName: options.deviceName,
        seq,
        createdAt: new Date(now()).toISOString(),
        entries: batch,
      } satisfies Batch);
      await writeSealed(remoteKeys.head(self), {
        seq,
        snapshotSeq,
        deviceName: options.deviceName,
      } satisfies Head);
      state.transaction(() => {
        for (const entry of batch) {
          addEntry(state, entry);
          state.setRecord(entry.path, {
            size: entry.size,
            mtimeMs: entry.mtimeMs,
            sha256: entry.sha256,
            deleted: entry.deleted,
            heads: [versionId(entry.version)],
          });
        }
        state.setCursor(self, seq);
        state.setMeta("counter", String(counter));
      });
      sent += batch.length;
      if (seq - snapshotSeq >= snapshotEvery) {
        await writeSnapshot(seq);
        await writeSealed(remoteKeys.head(self), {
          seq,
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
  async function mergeLive(live: Array<Entry>): Promise<Json | null> {
    const oldestFirst = [...live].sort((a, b) => compareNewest(b, a));
    const [first, ...rest] = oldestFirst;
    if (!first) return null;
    let merged = await entryJson(first);
    if (merged === null) return null;
    const folded = [versionId(first.version)];
    for (const entry of rest) {
      const theirs = await entryJson(entry);
      if (theirs === null) return null;
      const id = versionId(entry.version);
      const baseId = folded
        .map((done) => commonAncestor(state, done, id))
        .find((found) => found !== null);
      const baseEntry = baseId ? state.getEntry(baseId) : null;
      const base = baseEntry ? await entryJson(baseEntry) : null;
      merged = mergeJson(base, merged, theirs, false);
      folded.push(id);
    }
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
    if (contents.size === 1) return entryTarget(winner, [], false);
    if (path.endsWith(".json")) {
      const merged = await mergeLive(live);
      if (merged !== null) {
        for (const entry of live) {
          if (jsonEqual(merged, await entryJson(entry)))
            return entryTarget(entry, [], true);
        }
        const bytes = new Uint8Array(Buffer.from(formatJson(merged), "utf8"));
        return {
          deleted: false,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          entry: null,
          bytes,
          losers: [],
          merged: true,
        };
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
        await files.write(copy, entryContent(loser));
        return true;
      }
      if ((await hashLocal(copy, existing.size)) === loser.sha256) return false;
    }
    return false;
  }

  async function applyPath(path: string, report: SyncReport): Promise<void> {
    const heads = state.getHeads(path);
    const record = state.getRecord(path);
    if (heads.length === 0 || (record && sameHeads(heads, record.heads)))
      return;
    const target = await resolve(path, heads);
    const local = await files.stat(path);
    const clean = record
      ? record.deleted
        ? local === null
        : local !== null &&
          local.size === record.size &&
          local.mtimeMs === record.mtimeMs
      : local === null;
    const settle = (stat: FileStat | null) =>
      state.setRecord(path, {
        size: stat?.size ?? 0,
        mtimeMs: stat?.mtimeMs ?? 0,
        sha256: target.sha256,
        deleted: target.deleted,
        heads,
      });

    if (target.deleted) {
      if (!local) {
        settle(null);
      } else if (clean) {
        await files.remove(path);
        settle(null);
        report.removed += 1;
      } else {
        report.deferred += 1;
      }
      return;
    }

    /** A clean file still holds what the record says, so only a changed one is read again. */
    const localSha = !local
      ? null
      : clean
        ? record?.sha256
        : await hashLocal(path, local.size);
    if (local && localSha === target.sha256) {
      settle(local);
    } else if (!clean) {
      report.deferred += 1;
      return;
    } else {
      const content = target.bytes
        ? single(target.bytes)
        : target.entry
          ? entryContent(target.entry)
          : single(new Uint8Array(0));
      settle(await files.write(path, content));
      if (target.merged) report.merged += 1;
      else report.received += 1;
    }
    for (const loser of target.losers) {
      if (await writeConflictCopy(path, loser)) report.conflicts += 1;
    }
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
    const changed = new Set<string>();
    if (cycle === 0) {
      for (const path of await recoverOwn()) changed.add(path);
      for (const path of state.headPaths()) changed.add(path);
    }
    /** Reading first lets the scan recognize files another device already sent. */
    for (const path of await pull()) changed.add(path);
    report.sent = await commit(await scan());
    const files: Array<string> = [];
    const records: Array<string> = [];
    for (const path of [...changed].sort()) {
      (isRecordFile(path) ? records : files).push(path);
    }
    let applied = 0;
    const total = changed.size;
    const apply = async (path: string) => {
      await applyPath(path, report);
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
