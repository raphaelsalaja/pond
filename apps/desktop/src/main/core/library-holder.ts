import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  linkSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { uptime } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import log from "electron-log/main.js";
import { z } from "zod";
import type { PondPaths } from "../paths";
import { isProcessAlive } from "../single-instance";
import { withFileLock } from "./file-lock";

/** What holds a Library: the app's window, `Pond --server`, or an agent's MCP server making one edit. */
export type LibraryHost = "app" | "server" | "agent";

const HolderSchema = z.object({
  pid: z.number().int().positive(),
  token: z.string().min(1),
  host: z.enum(["app", "server", "agent"]),
  /** When this computer started, in milliseconds. A holder from before a restart is gone, whoever has its pid now. */
  boot: z.number().optional(),
  /** When the process started, as `ps` prints it. Tells the holder from a later process that was given its pid. */
  started: z.string().nullable().optional(),
  /** Windows only: the named pipe the holder keeps open. It is gone once the holder's process is, whoever has its pid now. */
  pipe: z.string().optional(),
});

export type LibraryHolder = z.infer<typeof HolderSchema>;

/** Two readings of the same start drift by clock corrections; two starts are a restart apart. */
const BOOT_DRIFT_MS = 10_000;

function bootTime(): number {
  return Date.now() - uptime() * 1000;
}

/**
 * Windows has no `ps`; there a holder is known by its named pipe.
 * `ps` prints local time, so the zone is pinned: two processes with different `TZ`, or a
 * zone change while Pond is open, must still read the same start for one process.
 */
export function processStart(pid: number): string | null {
  if (process.platform === "win32") return null;
  try {
    const text = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
    return text || null;
  } catch {
    return null;
  }
}

const PIPES = "\\\\.\\pipe\\";

/**
 * On Windows a holder keeps a named pipe open for as long as it holds the Library. The
 * system removes the pipe when the process ends, however it ends, so a holder file that
 * names a missing pipe was left by a process that is gone. Null where pipes aren't used,
 * or when one can't be opened: the pid and the restart time then decide.
 */
async function openHolderPipe(
  token: string,
): Promise<{ name: string; close: () => void } | null> {
  if (process.platform !== "win32") return null;
  const name = `pond-holder-${token}`;
  const server = createServer();
  /** The pipe must not keep a process alive that is otherwise done. */
  server.unref();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(PIPES + name, resolve);
    });
  } catch (error) {
    log.warn("[pond holder] opening the holder's pipe failed", error);
    return null;
  }
  return { name, close: () => void server.close() };
}

/** Lists the pipes instead of connecting to one, so the check never disturbs the holder. */
function isPipeOpen(name: string): boolean {
  try {
    return readdirSync(PIPES).includes(name);
  } catch (error) {
    log.warn("[pond holder] listing pipes failed", error);
    return true;
  }
}

let ownStart: string | null | undefined;

/** Cheap enough to ask on every retry: is the process there, and has the computer restarted since. */
function mayBeAlive(holder: LibraryHolder): boolean {
  if (!isProcessAlive(holder.pid)) return false;
  return (
    holder.boot === undefined ||
    Math.abs(holder.boot - bootTime()) <= BOOT_DRIFT_MS
  );
}

/** Starts `ps`, so a wait asks once per holder file it sees, not once per retry. */
function startedAsRecorded(
  holder: LibraryHolder,
  startOf: (pid: number) => string | null = processStart,
): boolean {
  if (process.platform === "win32" && holder.pipe) {
    return isPipeOpen(holder.pipe);
  }
  if (holder.pid === process.pid || !holder.started) return true;
  const started = startOf(holder.pid);
  return started === null || started === holder.started;
}

function isHolderAlive(holder: LibraryHolder): boolean {
  return mayBeAlive(holder) && startedAsRecorded(holder);
}

const RETRY_MS = 25;

/**
 * The holder file sits beside the index, in this computer's app data. Inside the
 * Library folder it would sync, and one computer's holder would block every other.
 */
export function holderFile(
  paths: Pick<PondPaths, "indexesDir" | "libraryId">,
): string {
  return join(paths.indexesDir, `${paths.libraryId}.holder`);
}

/**
 * Held by a visiting process for the length of each write to the Library's files, and by
 * the process that takes the Library while it undoes that visitor's unfinished write.
 * So a file the visitor was writing at the moment of the takeover lands before the undo.
 */
export function writeLockFile(
  paths: Pick<PondPaths, "indexesDir" | "libraryId">,
): string {
  return `${holderFile(paths)}.write`;
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function parse(text: string): LibraryHolder | null {
  try {
    const holder = HolderSchema.safeParse(JSON.parse(text));
    return holder.success ? holder.data : null;
  } catch {
    return null;
  }
}

/** The process that holds the Library for editing, or null when none does or the one that did has exited. */
export function readHolder(file: string): LibraryHolder | null {
  const text = readText(file);
  const holder = text === null ? null : parse(text);
  return holder && isHolderAlive(holder) ? holder : null;
}

/** A hard link either makes the whole file or fails, so no reader ever sees a half-written holder. */
function create(file: string, text: string, token: string): boolean {
  const draft = `${file}.${token}`;
  writeFileSync(draft, text, "utf8");
  try {
    linkSync(draft, file);
    return true;
  } catch (cause) {
    const code = z.object({ code: z.string() }).safeParse(cause).data?.code;
    if (code !== "EEXIST") throw cause;
    return false;
  } finally {
    rmSync(draft, { force: true });
  }
}

/** Removes the holder file while it still reads `text`, under a lock, so two processes can't each clear the other's new one. */
async function clear(file: string, text: string): Promise<void> {
  await withFileLock(`${file}.clear`, async () => {
    if (readText(file) === text) rmSync(file, { force: true });
  });
}

export type LibraryHold =
  | {
      held: true;
      /** True when a live holder outlasted the wait and lost the Library to this process. */
      forced: boolean;
      release: () => void;
      /** Whether another process has taken the Library since. */
      lost: () => boolean;
    }
  | { held: false; by: LibraryHolder };

/**
 * Makes this process the one that edits the Library on this computer, until `release`.
 * Waits `waitMs` for a live holder to finish. With `force`, takes the Library from a
 * holder that outlasts the wait: the app must open even when an edit elsewhere hangs.
 */
export async function holdLibrary(
  file: string,
  host: LibraryHost,
  {
    waitMs = 0,
    force = false,
    startOf = processStart,
  }: {
    waitMs?: number;
    force?: boolean;
    /** Reads when a process started; tests pass one that counts its calls. */
    startOf?: (pid: number) => string | null;
  } = {},
): Promise<LibraryHold> {
  const token = randomUUID();
  ownStart ??= processStart(process.pid);
  /** Opened before the holder file names it, so no reader finds the file and not the pipe. */
  const pipe = await openHolderPipe(token);
  const text = JSON.stringify({
    pid: process.pid,
    token,
    host,
    boot: bootTime(),
    started: ownStart,
    pipe: pipe?.name,
  });
  try {
    return await holdWith(file, text, token, pipe?.close, {
      waitMs,
      force,
      startOf,
    });
  } catch (error) {
    pipe?.close();
    throw error;
  }
}

async function holdWith(
  file: string,
  text: string,
  token: string,
  closePipe: (() => void) | undefined,
  {
    waitMs,
    force,
    startOf,
  }: {
    waitMs: number;
    force: boolean;
    startOf: (pid: number) => string | null;
  },
): Promise<LibraryHold> {
  const deadline = Date.now() + waitMs;
  let forced = false;
  /** The holder file last checked against `ps`, and what that found. */
  let checked: { text: string; sameProcess: boolean } | undefined;
  for (;;) {
    if (create(file, text, token)) {
      return {
        held: true,
        forced,
        release: () => {
          if (readText(file) === text) rmSync(file, { force: true });
          closePipe?.();
        },
        lost: () => readText(file) !== text,
      };
    }
    const current = readText(file);
    if (current === null) continue;
    const holder = parse(current);
    const alive = holder !== null && mayBeAlive(holder);
    /** Reading a start runs a program, so it is asked only about a pid that is in use. */
    if (holder && alive && checked?.text !== current) {
      checked = {
        text: current,
        sameProcess: startedAsRecorded(holder, startOf),
      };
    }
    if (!holder || !alive || !checked?.sameProcess) {
      await clear(file, current);
      continue;
    }
    if (Date.now() >= deadline) {
      if (!force) {
        closePipe?.();
        return { held: false, by: holder };
      }
      log.warn("[pond holder] taking the Library from a holder", holder);
      forced = true;
      await clear(file, current);
      continue;
    }
    await sleep(RETRY_MS);
  }
}

/** The app took the Library while this process was editing it, so the edit stops before it commits. */
export class LibraryTakenError extends Error {
  constructor() {
    super("Another process took the Library during the change.");
    this.name = "LibraryTakenError";
  }
}
