import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import log from "electron-log/main.js";
import { INFO_FILE, VECTOR_FILE } from "../lib/library-format";
import { isSaveFolderName } from "../lib/library-sidecars";
import { EXCERPTS_DIR } from "./excerpts/format";
import { REQUESTS_DIR } from "./library-sync/requests";
import { MEMORY_DIR } from "./memory/format";

/** What changed under the Library since the last flush. */
export interface LibraryChanges {
  saves: Set<string>;
  organization: boolean;
  /** `tags.json` changed. */
  tags?: boolean;
  /** `settings.json` changed. */
  settings?: boolean;
  /** Something under `memory/` changed. */
  memory?: boolean;
  /** A phone added or changed something under `requests/`. */
  requests?: boolean;
  /** Something under `excerpts/` changed. */
  excerpts?: boolean;
  /** Saves whose `embedding.json` changed, such as a vector another computer built. */
  vectors?: Set<string>;
}

export interface LibraryWatchRuntime {
  root: string;
  platform: NodeJS.Platform;
  /** Applies one batch of changes. Batches never overlap. */
  apply(changes: LibraryChanges): Promise<void>;
  /** Walks every record. Used where the platform has no recursive watch. */
  poll(): Promise<void>;
}

/** A sync tool writes a Save's files one by one, so changes wait for a quiet moment before reconcile reads them. */
const QUIET_MS = 750;
const MAX_WAIT_MS = 5000;
const REARM_MS = 30_000;
const POLL_MS = 2 * 60_000;

/**
 * Maps a path the Library watcher reported, relative to the Library root, to what it
 * changed. A Save counts when its directory or its `info.json` changed, and its vector when
 * its `embedding.json` did; thumbnails and other files Pond writes beside the record are ignored. Any visible path under
 * `memory/` or `excerpts/` counts, since a file there can be added, edited, moved or
 * removed, and so does any visible path under `requests/`, where a phone asks for a Save.
 */
export function libraryChangeAt(
  relative: string,
):
  | { kind: "save"; id: string }
  | { kind: "organization" }
  | { kind: "tags" }
  | { kind: "settings" }
  | { kind: "memory" }
  | { kind: "requests" }
  | { kind: "excerpts" }
  | { kind: "vector"; id: string }
  | null {
  const parts = relative.split(/[\\/]/).filter(Boolean);
  if (parts.length === 1 && parts[0] === "organization.json") {
    return { kind: "organization" };
  }
  if (parts.length === 1 && parts[0] === "tags.json") {
    return { kind: "tags" };
  }
  if (parts.length === 1 && parts[0] === "settings.json") {
    return { kind: "settings" };
  }
  if (parts[0] === MEMORY_DIR) {
    const name = parts.at(-1) ?? "";
    return name.startsWith(".") ? null : { kind: "memory" };
  }
  if (parts[0] === REQUESTS_DIR) {
    const name = parts.at(-1) ?? "";
    return name.startsWith(".") ? null : { kind: "requests" };
  }
  if (parts[0] === EXCERPTS_DIR) {
    const name = parts.at(-1) ?? "";
    return name.startsWith(".") ? null : { kind: "excerpts" };
  }
  const [items, folder, file, ...rest] = parts;
  if (items !== "items" || !folder || !isSaveFolderName(folder)) return null;
  const id = folder.slice(0, -".info".length);
  if (rest.length === 0 && file === VECTOR_FILE) return { kind: "vector", id };
  if (rest.length > 0 || (file !== undefined && file !== INFO_FILE)) {
    return null;
  }
  return { kind: "save", id };
}

export type LibraryChange = NonNullable<ReturnType<typeof libraryChangeAt>>;

export interface ChangeBatcher {
  add(change: LibraryChange): void;
  flush(): Promise<void>;
  stop(): void;
}

/** Gathers changes and applies them once the Library is quiet, or after `maxWaitMs` of steady change. */
export function createChangeBatcher(input: {
  apply(changes: LibraryChanges): Promise<void>;
  quietMs?: number;
  maxWaitMs?: number;
}): ChangeBatcher {
  const quietMs = input.quietMs ?? QUIET_MS;
  const maxWaitMs = input.maxWaitMs ?? MAX_WAIT_MS;
  let pending: LibraryChanges = { saves: new Set(), organization: false };
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  let again = false;
  let stopped = false;

  const clearTimers = (): void => {
    clearTimeout(quiet);
    clearTimeout(deadline);
    quiet = undefined;
    deadline = undefined;
  };

  const flush = async (): Promise<void> => {
    clearTimers();
    if (running) {
      again = true;
      return running;
    }
    if (
      stopped ||
      (pending.saves.size === 0 &&
        !pending.organization &&
        !pending.tags &&
        !pending.settings &&
        !pending.memory &&
        !pending.requests &&
        !pending.excerpts &&
        !pending.vectors?.size)
    ) {
      return;
    }
    const batch = pending;
    pending = { saves: new Set(), organization: false };
    running = input
      .apply(batch)
      .catch((cause: unknown) =>
        log.warn("[pond library] couldn't apply synced changes", cause),
      )
      .finally(() => {
        running = null;
        if (again) {
          again = false;
          schedule();
        }
      });
    return running;
  };

  const schedule = (): void => {
    if (stopped) return;
    clearTimeout(quiet);
    quiet = setTimeout(() => void flush(), quietMs);
    deadline ??= setTimeout(() => void flush(), maxWaitMs);
  };

  return {
    add(change) {
      if (change.kind === "organization") pending.organization = true;
      else if (change.kind === "tags") pending.tags = true;
      else if (change.kind === "settings") pending.settings = true;
      else if (change.kind === "memory") pending.memory = true;
      else if (change.kind === "requests") pending.requests = true;
      else if (change.kind === "excerpts") pending.excerpts = true;
      else if (change.kind === "vector") {
        pending.vectors ??= new Set();
        pending.vectors.add(change.id);
      } else pending.saves.add(change.id);
      if (running) again = true;
      else schedule();
    },
    flush,
    stop() {
      stopped = true;
      clearTimers();
    },
  };
}

/**
 * Applies `info.json`, `organization.json`, `tags.json`, `settings.json` and `memory/` changes that
 * arrive while Pond runs, such as those synced from another Mac. macOS and Windows watch the whole Library.
 * Linux has no native recursive watch, so it watches the Library's top-level files and walks
 * records every two minutes.
 */
export function startLibraryWatch(runtime: LibraryWatchRuntime): () => void {
  const batcher = createChangeBatcher({
    apply: (changes) => runtime.apply(changes),
  });
  const recursive =
    runtime.platform === "darwin" || runtime.platform === "win32";
  let watcher: FSWatcher | null = null;
  let rearm: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const arm = (): void => {
    rearm = undefined;
    if (stopped) return;
    try {
      watcher = watch(runtime.root, { recursive }, (_event, filename) => {
        if (!filename) return;
        const change = libraryChangeAt(filename.toString());
        if (change) batcher.add(change);
      });
      watcher.on("error", (cause: unknown) => {
        log.warn("[pond library] library watch stopped", cause);
        watcher?.close();
        watcher = null;
        if (!stopped) rearm ??= setTimeout(arm, REARM_MS);
      });
    } catch (cause) {
      log.warn("[pond library] library watch unavailable", cause);
      if (!stopped) rearm ??= setTimeout(arm, REARM_MS);
    }
  };

  arm();
  const poll = recursive
    ? undefined
    : setInterval(() => {
        void runtime
          .poll()
          .catch((cause: unknown) =>
            log.warn("[pond library] library poll failed", cause),
          );
      }, POLL_MS);
  poll?.unref();

  return () => {
    stopped = true;
    batcher.stop();
    watcher?.close();
    watcher = null;
    clearTimeout(rearm);
    clearInterval(poll);
  };
}
