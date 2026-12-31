/** Runs Library sync for the open Library, and sets it up, pauses it and turns it off. */
import { existsSync, watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join, sep } from "node:path";
import {
  createNodeFiles,
  createRemoteLibrary,
  createSyncEngine,
  deriveLibraryKeys,
  LibraryExistsError,
  openRemoteLibrary,
  pairingLink,
  PondSyncError,
  readManifest,
  S3Error,
  syncsByDefault,
  UnsupportedFormatError,
  WrongSecretError,
} from "@pond/sync";
import type {
  DEFAULT_KDF,
  LibraryKeys,
  RemoteStore,
  SyncEngine,
} from "@pond/sync";
import log from "electron-log/main.js";
import type {
  LibrarySyncBucketContents,
  LibrarySyncBucketFailure,
  LibrarySyncJoin,
  LibrarySyncProgress,
  LibrarySyncQueryResults,
  LibrarySyncSecretKind,
  LibrarySyncStatus,
  LibrarySyncTarget,
} from "../../../shared/library-sync-contracts";
import { VIDEO_CACHE_DIR } from "../../lib/library-format";
import { isSamePath } from "../../lib/path-identity";
import { renameWithRetry } from "../../lib/rename-retry";
import { cloudDriveAt } from "./cloud-drive";
import { createSyncConfigStore } from "./config";
import type { LibrarySyncConfig, SecretStore } from "./config";
import { openSqliteStateStore } from "./state-store";
import type { SqliteStateStore } from "./state-store";

/** How often an idle Library checks the bucket for other devices' changes. */
const POLL_MS = 60_000;
/** Local edits wait for a quiet moment, so a Save's files go out together. */
const QUIET_MS = 5000;
const BACKOFF_MS = [60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000];
const LAST_SYNCED_META = "pond:last-synced-at";

type Result<Name extends keyof LibrarySyncQueryResults> =
  LibrarySyncQueryResults[Name];

export interface LibrarySyncDeps {
  /** The bucket's S3 API, or the Library's place in Pond Sync. */
  remoteFor(target: LibrarySyncTarget): RemoteStore;
  secrets: SecretStore;
  /** Holds one SQLite file per synced Library under `sync/`. */
  appData: string;
  isOnline(): boolean;
  /** Shown to other devices, such as in the name of a conflict copy. */
  deviceName: string;
  /** Runs after each sync with the Library's folder, such as to make Saves a phone asked for. Returns how many files it changed. */
  afterSync?(root: string): Promise<number>;
  /** Identifies this computer, so sync state copied to another one starts a new device there. */
  machineId?(): string | undefined;
  /** Opens a Library's sync state; tests keep it in memory. */
  openState?: (file: string) => SqliteStateStore;
}

/** Everything under the Library takes part except hidden names and the video preview cache. */
function includes(path: string): boolean {
  return (
    syncsByDefault(path) &&
    path !== `${VIDEO_CACHE_DIR}/` &&
    !path.startsWith(`${VIDEO_CACHE_DIR}/`)
  );
}

function keysFrom(config: LibrarySyncConfig): LibraryKeys {
  return deriveLibraryKeys(
    new Uint8Array(Buffer.from(config.libraryKey, "base64")),
  );
}

const encodeKey = (keys: LibraryKeys) =>
  Buffer.from(keys.libraryKey).toString("base64");

const KEY_ERRORS = new Set([
  "AccessDenied",
  "InvalidAccessKeyId",
  "SignatureDoesNotMatch",
  "Unauthorized",
]);

const POND_FAILURES = {
  signed_out: "signed_out",
  plan_required: "plan_required",
  quota_exceeded: "quota_exceeded",
  unreachable: "unreachable",
} satisfies Record<string, LibrarySyncBucketFailure>;

function isPondFailure(code: string): code is keyof typeof POND_FAILURES {
  return Object.hasOwn(POND_FAILURES, code);
}

function bucketFailure(cause: unknown): LibrarySyncBucketFailure {
  if (cause instanceof UnsupportedFormatError) return "newer_format";
  if (cause instanceof PondSyncError) {
    return isPondFailure(cause.code)
      ? POND_FAILURES[cause.code]
      : "bucket_error";
  }
  if (cause instanceof S3Error) {
    if (cause.code === "NoSuchBucket") return "no_bucket";
    if (
      cause.status === 401 ||
      cause.status === 403 ||
      KEY_ERRORS.has(cause.code)
    ) {
      return "keys_rejected";
    }
    return "bucket_error";
  }
  return "unreachable";
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** Lists the bucket first, so a missing bucket or wrong keys show up before anything reads the Library. */
async function inspect(
  remote: RemoteStore,
): Promise<{ contents: "empty" } | { contents: "library"; libraryId: string }> {
  await remote.listFolders("");
  const manifest = await readManifest(remote);
  return manifest
    ? { contents: "library", libraryId: manifest.libraryId }
    : { contents: "empty" };
}

async function isEmptyFolder(path: string): Promise<boolean> {
  try {
    const names = await readdir(path);
    return names.every((name) => name.startsWith("."));
  } catch {
    return !existsSync(path);
  }
}

/** What a Library with no sync shows. A second window's Library never syncs. */
export function librarySyncOff(): LibrarySyncStatus {
  return { ...restingStatus("off", null), join: null };
}

function restingStatus(
  state: LibrarySyncStatus["state"],
  config: LibrarySyncConfig | null,
  blockedBy: string | null = null,
): LibrarySyncStatus {
  const target = config?.bucket;
  const bucket = target?.kind === "pond" ? null : target;
  return {
    state,
    service: !target ? null : target.kind === "pond" ? "pond" : "bucket",
    bucket: bucket?.bucket ?? null,
    endpoint: bucket?.endpoint || null,
    lastSyncedAt: null,
    progress: null,
    error: null,
    blockedBy,
    join: null,
  };
}

interface Runner {
  status(): LibrarySyncStatus;
  syncNow(): void;
  stop(): Promise<void>;
}

interface Engine {
  engine: SyncEngine;
  state: SqliteStateStore;
}

/** A Library syncs to its own place in Pond Sync, named by its id; a bucket holds one Library. */
function targetFor(
  target: LibrarySyncTarget,
  libraryId: string,
): LibrarySyncTarget {
  return target.kind === "pond" ? { kind: "pond", library: libraryId } : target;
}

/**
 * `testKdf` weakens the key that protects a new Library's password, so tests run fast. It stays out
 * of `deps` so the app can't pass it by accident; without it, new Libraries use `DEFAULT_KDF`.
 */
export function createLibrarySyncService(
  deps: LibrarySyncDeps,
  testKdf?: typeof DEFAULT_KDF,
) {
  const configs = createSyncConfigStore(deps.secrets);
  const stateFile = (libraryId: string) =>
    join(deps.appData, "sync", `${libraryId}.db`);

  async function removeState(libraryId: string): Promise<void> {
    const file = stateFile(libraryId);
    await Promise.all(
      ["", "-wal", "-shm"].map((suffix) =>
        rm(`${file}${suffix}`, { force: true }),
      ),
    );
  }

  function engineFor(
    root: string,
    libraryId: string,
    config: LibrarySyncConfig,
    onProgress: (progress: LibrarySyncProgress) => void,
  ): Engine {
    const state = (deps.openState ?? openSqliteStateStore)(
      stateFile(libraryId),
    );
    const engine = createSyncEngine({
      remote: deps.remoteFor(config.bucket),
      files: createNodeFiles(root, {
        include: includes,
        rename: (from, to) => renameWithRetry(from, to),
      }),
      state,
      keys: keysFrom(config),
      deviceName: deps.deviceName,
      /** A phone that just connected is a new device; finding it each sync makes its first Save arrive within a minute. One list request a minute. */
      discoverEvery: 1,
      machineId: deps.machineId?.(),
      onProgress,
    });
    return { engine, state };
  }

  /** Syncs now, every minute after, and a few seconds after files in the Library change. */
  function startRunner(
    root: string,
    libraryId: string,
    config: LibrarySyncConfig,
  ): Runner {
    let progress: LibrarySyncProgress | null = null;
    const { engine, state } = engineFor(root, libraryId, config, (next) => {
      progress = next;
    });
    const stored = Number(state.getMeta(LAST_SYNCED_META));
    let lastSyncedAt: number | null = stored > 0 ? stored : null;
    let error: string | null = null;
    let offline = false;
    let failures = 0;
    let stopped = false;
    let running: Promise<void> | null = null;
    let again = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let watcher: FSWatcher | null = null;

    const schedule = (ms: number) => {
      clearTimeout(timer);
      if (stopped) return;
      timer = setTimeout(run, ms);
      timer.unref();
    };

    async function cycle(): Promise<void> {
      if (!deps.isOnline()) {
        offline = true;
        schedule(POLL_MS);
        return;
      }
      offline = false;
      try {
        await engine.sync();
        /** New Saves and removed requests go out on the next run, without waiting for the watcher. */
        if (((await deps.afterSync?.(root)) ?? 0) > 0) again = true;
        failures = 0;
        error = null;
        lastSyncedAt = Date.now();
        state.setMeta(LAST_SYNCED_META, String(lastSyncedAt));
      } catch (cause) {
        failures += 1;
        error = describe(cause);
        log.warn("[pond sync] sync failed", cause);
      } finally {
        progress = null;
      }
      const backoff = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1];
      schedule(backoff ?? POLL_MS);
    }

    function run(): void {
      if (stopped) return;
      if (running) {
        again = true;
        return;
      }
      running = cycle().finally(() => {
        running = null;
        if (again) {
          again = false;
          run();
        }
      });
    }

    /** Linux has no recursive watch; there the minute-by-minute sync finds local edits. */
    if (process.platform === "darwin" || process.platform === "win32") {
      try {
        watcher = watch(root, { recursive: true }, (_event, filename) => {
          if (!filename) return;
          if (!includes(filename.toString().split(sep).join("/"))) return;
          clearTimeout(quiet);
          quiet = setTimeout(run, QUIET_MS);
        });
        watcher.on("error", (cause: unknown) => {
          log.warn("[pond sync] library watch stopped", cause);
          watcher?.close();
          watcher = null;
        });
      } catch (cause) {
        log.warn("[pond sync] library watch unavailable", cause);
      }
    }

    run();

    return {
      status() {
        const current = error
          ? "error"
          : offline
            ? "offline"
            : running
              ? "syncing"
              : "idle";
        return {
          ...restingStatus(current, config),
          lastSyncedAt,
          progress,
          error,
        };
      },
      syncNow: run,
      async stop() {
        stopped = true;
        clearTimeout(timer);
        clearTimeout(quiet);
        watcher?.close();
        watcher = null;
        await running?.catch(() => undefined);
        state.close();
      },
    };
  }

  let generation = 0;
  let open: { root: string; libraryId: string } | null = null;
  let runner: Runner | null = null;
  /** What status reports while nothing runs: off, paused, or blocked. */
  let resting = restingStatus("off", null);
  /** A synced Library downloading into a new folder. It outlives Library switches. */
  let joining: LibrarySyncJoin | null = null;

  /** Per Library, resolves once every runner told to stop has finished the sync it was in. */
  const closing = new Map<string, Promise<void>>();
  /** Per Library, turning on, connecting, pausing and turning off, in the order they were asked for. */
  const changes = new Map<string, Promise<void>>();

  /** Stops syncing but keeps the Library open. */
  async function halt(): Promise<void> {
    generation += 1;
    const stopping = runner;
    runner = null;
    if (!open) return;
    const closed = (closing.get(open.libraryId) ?? Promise.resolve())
      .then(() => stopping?.stop())
      .catch((cause: unknown) =>
        log.warn("[pond sync] stopping failed", cause),
      );
    closing.set(open.libraryId, closed);
    await closed;
  }

  async function stop(): Promise<void> {
    const halted = halt();
    open = null;
    await halted;
  }

  /** Runs a Library's change after the ones before it, so it reads the settings they left. */
  function inTurn<T>(libraryId: string, change: () => Promise<T>): Promise<T> {
    const result = (changes.get(libraryId) ?? Promise.resolve()).then(change);
    changes.set(
      libraryId,
      result.then(
        () => {},
        () => {},
      ),
    );
    return result;
  }

  /** Starts sync for the Library that just opened, if it was set up. */
  async function start(root: string, libraryId: string): Promise<void> {
    void halt();
    /** Set before waiting, so a change made meanwhile knows its Library and a later start or stop wins. */
    const current = generation;
    open = { root, libraryId };
    resting = restingStatus("off", null);
    /** Another Library's last sync can take minutes, and this one doesn't touch its files. */
    await closing.get(libraryId);
    if (current !== generation) return;
    let config = await configs.read(libraryId);
    if (current !== generation || !config) return;
    if (!isSamePath(config.root, root)) {
      if (existsSync(config.root)) {
        resting = restingStatus("blocked", config, "copy");
        return;
      }
      /** The Library moved; the old folder is gone, so this is the same Library. */
      config = { ...config, root };
      await configs.write(libraryId, config);
      if (current !== generation) return;
    }
    const drive = cloudDriveAt(root);
    if (drive) {
      resting = restingStatus("blocked", config, drive);
      return;
    }
    if (config.paused) {
      resting = restingStatus("paused", config);
      return;
    }
    runner = startRunner(root, libraryId, config);
  }

  /** Starts sync again with the settings a change just stored, unless its Library closed meanwhile. */
  async function restart(libraryId: string): Promise<void> {
    if (open?.libraryId === libraryId) await start(open.root, libraryId);
  }

  function status(): LibrarySyncStatus {
    const current = runner?.status() ?? resting;
    return { ...current, join: joining ? { ...joining } : null };
  }

  async function checkBucket(
    bucket: LibrarySyncTarget,
  ): Promise<Result<"librarySync.checkBucket">> {
    try {
      const found = await inspect(deps.remoteFor(bucket));
      const contents: LibrarySyncBucketContents =
        found.contents === "empty"
          ? "empty"
          : found.libraryId === open?.libraryId
            ? "this_library"
            : "other_library";
      return { ok: true, contents };
    } catch (cause) {
      log.warn("[pond sync] bucket check failed", cause);
      return { ok: false, reason: bucketFailure(cause) };
    }
  }

  /** Turns on sync for the open Library in an empty bucket. The recovery code is shown once. */
  async function create(
    requested: LibrarySyncTarget,
    password: string,
  ): Promise<Result<"librarySync.create">> {
    const target = open;
    if (!target) return { ok: false, reason: "no_library" };
    if (cloudDriveAt(target.root)) {
      return { ok: false, reason: "in_cloud_drive" };
    }
    return inTurn(target.libraryId, async () => {
      const bucket = targetFor(requested, target.libraryId);
      const remote = deps.remoteFor(bucket);
      try {
        const found = await inspect(remote);
        if (found.contents !== "empty")
          return { ok: false, reason: "not_empty" };
        const created = await createRemoteLibrary(
          remote,
          target.libraryId,
          password,
          testKdf,
        );
        await removeState(target.libraryId);
        await configs.write(target.libraryId, {
          bucket,
          root: target.root,
          libraryKey: encodeKey(created.keys),
          paused: false,
        });
        await restart(target.libraryId);
        return { ok: true, recoveryCode: created.recoveryCode };
      } catch (cause) {
        if (cause instanceof LibraryExistsError) {
          return { ok: false, reason: "not_empty" };
        }
        log.warn("[pond sync] turning on sync failed", cause);
        return { ok: false, reason: bucketFailure(cause) };
      }
    });
  }

  /** Reconnects the open Library to the bucket that already syncs it, such as after reinstalling Pond. */
  async function connect(
    requested: LibrarySyncTarget,
    secret: string,
    kind: LibrarySyncSecretKind,
  ): Promise<Result<"librarySync.connect">> {
    const target = open;
    if (!target) return { ok: false, reason: "no_library" };
    if (cloudDriveAt(target.root)) {
      return { ok: false, reason: "in_cloud_drive" };
    }
    return inTurn(target.libraryId, async () => {
      const bucket = targetFor(requested, target.libraryId);
      const remote = deps.remoteFor(bucket);
      try {
        const found = await inspect(remote);
        if (found.contents === "empty") return { ok: false, reason: "empty" };
        if (found.libraryId !== target.libraryId) {
          return { ok: false, reason: "other_library" };
        }
        const opened = await openRemoteLibrary(remote, secret, kind);
        await configs.write(target.libraryId, {
          bucket,
          root: target.root,
          libraryKey: encodeKey(opened.keys),
          paused: false,
        });
        await restart(target.libraryId);
        return { ok: true };
      } catch (cause) {
        if (cause instanceof WrongSecretError) {
          return { ok: false, reason: "wrong_secret" };
        }
        log.warn("[pond sync] connecting failed", cause);
        return { ok: false, reason: bucketFailure(cause) };
      }
    });
  }

  /** Unlocks another synced Library in the bucket, before asking where to put it. */
  async function unlockOther(
    bucket: LibrarySyncTarget,
    secret: string,
    kind: LibrarySyncSecretKind,
  ): Promise<
    | { ok: true; libraryId: string; keys: LibraryKeys }
    | {
        ok: false;
        reason:
          | LibrarySyncBucketFailure
          | "wrong_secret"
          | "empty"
          | "this_library";
      }
  > {
    const remote = deps.remoteFor(bucket);
    try {
      const found = await inspect(remote);
      if (found.contents === "empty") return { ok: false, reason: "empty" };
      if (found.libraryId === open?.libraryId) {
        return { ok: false, reason: "this_library" };
      }
      const opened = await openRemoteLibrary(remote, secret, kind);
      return { ok: true, libraryId: found.libraryId, keys: opened.keys };
    } catch (cause) {
      if (cause instanceof WrongSecretError) {
        return { ok: false, reason: "wrong_secret" };
      }
      log.warn("[pond sync] unlocking failed", cause);
      return { ok: false, reason: bucketFailure(cause) };
    }
  }

  /**
   * Downloads a synced Library into a new folder. It opens once every file is there, so Pond reads
   * the Library's own id and records rather than starting a new Library in the folder.
   */
  async function joinLibrary(input: {
    bucket: LibrarySyncTarget;
    path: string;
    libraryId: string;
    keys: LibraryKeys;
  }): Promise<Result<"librarySync.join">> {
    if (!(await isEmptyFolder(input.path))) {
      return { ok: false, reason: "not_empty_folder" };
    }
    await mkdir(input.path, { recursive: true });
    const config: LibrarySyncConfig = {
      bucket: input.bucket,
      root: input.path,
      libraryKey: encodeKey(input.keys),
      paused: false,
    };
    await removeState(input.libraryId);
    await configs.write(input.libraryId, config);
    let job: LibrarySyncJoin = {
      path: input.path,
      state: "downloading",
      progress: null,
      error: null,
    };
    joining = job;
    const update = (next: Partial<LibrarySyncJoin>) => {
      job = { ...job, ...next };
      if (joining?.path === job.path) joining = job;
    };
    const { engine, state } = engineFor(
      input.path,
      input.libraryId,
      config,
      (progress) => update({ progress }),
    );
    void engine
      .sync()
      .then(() => {
        state.setMeta(LAST_SYNCED_META, String(Date.now()));
        update({ state: "ready", progress: null });
      })
      .catch((cause: unknown) => {
        log.warn("[pond sync] downloading the Library failed", cause);
        update({ state: "failed", progress: null, error: describe(cause) });
      })
      .finally(() => state.close());
    return { ok: true, path: input.path };
  }

  function dismissJoin(): void {
    if (joining?.state !== "downloading") joining = null;
  }

  async function setPaused(paused: boolean): Promise<void> {
    if (!open) return;
    const { libraryId } = open;
    await inTurn(libraryId, async () => {
      const config = await configs.read(libraryId);
      if (!config) return;
      await configs.write(libraryId, { ...config, paused });
      await restart(libraryId);
    });
  }

  /**
   * A link a phone scans to open the synced Library with nothing to type. It holds the bucket's
   * keys and the Library key, so it's made only when asked for and never stored.
   */
  async function pairing(): Promise<string | null> {
    if (!open) return null;
    const config = await configs.read(open.libraryId);
    /** A Pond Sync Library has no bucket keys to share; the phone signs in to Pond Sync instead. */
    if (!config || config.bucket.kind === "pond") return null;
    return pairingLink({
      ...config.bucket,
      libraryId: open.libraryId,
      libraryKey: config.libraryKey,
    });
  }

  /** Stops syncing the open Library on this computer. The bucket and every other device keep their copy. */
  async function disconnect(): Promise<void> {
    if (!open) return;
    const { libraryId } = open;
    await inTurn(libraryId, async () => {
      if (open?.libraryId === libraryId) await halt();
      else await closing.get(libraryId);
      await configs.forget(libraryId);
      await removeState(libraryId);
      await restart(libraryId);
    });
  }

  return {
    start,
    stop,
    status,
    openLibraryId: () => open?.libraryId ?? null,
    syncNow: () => runner?.syncNow(),
    checkBucket,
    create,
    connect,
    unlockOther,
    join: joinLibrary,
    dismissJoin,
    setPaused,
    pairing,
    disconnect,
  };
}
