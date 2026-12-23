import { randomUUID } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { open, readFile, rm, stat, utimes } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import log from "electron-log/main.js";
import { z } from "zod";

const RETRY_MS = 20;
const WAIT_MS = 10_000;
/** Without a heartbeat a write takes milliseconds; a lock this old was left by a process that died mid-write. */
const STALE_MS = 30_000;

type RemoveFile = (path: string) => Promise<void>;
type OpenNewFile = (path: string) => Promise<FileHandle>;

/** How lock files are made and deleted; tests swap these to widen races and inject errors. */
type LockFiles = { openNewFile: OpenNewFile; removeFile: RemoveFile };

const removeLockFile: RemoveFile = (path) => rm(path, { force: true });
const openNewLockFile: OpenNewFile = (path) => open(path, "wx");

/**
 * Windows refuses to open a file another holder is still deleting with EPERM
 * or EBUSY, not EEXIST. That clears in milliseconds; a real permission error
 * doesn't, so these are retried only until the wait runs out.
 */
const DELETING_CODES = new Set(["EPERM", "EBUSY"]);

const ErrorCodeSchema = z.object({ code: z.string() });

function errorCode(cause: unknown): string | undefined {
  return ErrorCodeSchema.safeParse(cause).data?.code;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    /** EPERM means the process exists but belongs to someone else. */
    return errorCode(cause) === "EPERM";
  }
}

/** The lock file holds `<pid> <token>`, so a process only ever removes the lock it took. */
function owner(text: string): { pid: number; token: string } | null {
  const [pid, token] = text.trim().split(" ");
  const parsed = Number.parseInt(pid ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 && token
    ? { pid: parsed, token }
    : null;
}

/** A lock whose owner exited, or that outlived any real write, can be taken over. */
async function staleText(path: string): Promise<string | null> {
  const [text, stamp] = await Promise.all([
    readFile(path, "utf8").catch(() => null),
    stat(path).catch(() => null),
  ]);
  if (text === null || !stamp) return null;
  if (Date.now() - stamp.mtimeMs > STALE_MS) return text;
  const held = owner(text);
  /** A half-written lock is fresh: its owner is still writing its pid. */
  if (!held) return null;
  return processAlive(held.pid) ? null : text;
}

/**
 * Removes the file only if it still holds `text`. Safe for a holder releasing
 * its own lock, and for a stale lock only inside `takeOver`: otherwise another
 * process could replace the file between the read and the removal.
 */
async function removeIfStill(
  path: string,
  text: string,
  removeFile: RemoveFile,
): Promise<void> {
  const current = await readFile(path, "utf8").catch(() => null);
  if (current === text) await removeFile(path);
}

/** Creates the file at `path` holding `text`, or reports that one is already there. */
async function create(
  path: string,
  text: string,
  openNewFile: OpenNewFile,
): Promise<boolean> {
  try {
    const handle = await openNewFile(path);
    try {
      await handle.writeFile(text, "utf8");
    } finally {
      await handle.close();
    }
    return true;
  } catch (cause) {
    if (errorCode(cause) !== "EEXIST") throw cause;
    return false;
  }
}

function ownText(): string {
  return `${process.pid} ${randomUUID()}`;
}

/**
 * Removes the stale lock `stale` while holding `<path>.takeover`, so only one
 * process takes over at a time. Nobody can create the lock while the stale one
 * is there, and nobody else can remove it without the takeover file, so the
 * check and the removal can't be split by another process's takeover. False
 * when another process is taking over.
 */
async function takeOver(
  path: string,
  stale: string,
  { openNewFile, removeFile }: LockFiles,
): Promise<boolean> {
  const guard = `${path}.takeover`;
  const text = ownText();
  if (!(await create(guard, text, openNewFile))) {
    /** A takeover takes milliseconds; a takeover file whose owner died is taken over like a lock, so two processes can't clear it twice. */
    const abandoned = await staleText(guard);
    if (abandoned === null) return false;
    return takeOver(guard, abandoned, { openNewFile, removeFile });
  }
  try {
    await removeIfStill(path, stale, removeFile);
  } finally {
    await removeIfStill(guard, text, removeFile);
  }
  return true;
}

/** The lock's text once this process holds it, or null when the wait ran out. */
async function acquire(
  path: string,
  waitMs: number,
  files: LockFiles,
): Promise<string | null> {
  const deadline = Date.now() + waitMs;
  const text = ownText();
  for (;;) {
    try {
      if (await create(path, text, files.openNewFile)) return text;
      const stale = await staleText(path);
      if (stale !== null && (await takeOver(path, stale, files))) continue;
    } catch (cause) {
      const deleting = DELETING_CODES.has(errorCode(cause) ?? "");
      if (!deleting || Date.now() >= deadline) throw cause;
    }
    if (Date.now() >= deadline) return null;
    await sleep(RETRY_MS);
  }
}

/**
 * Runs `run` while this process holds the lock file at `path`, or reports
 * that another process kept it past `waitMs`.
 */
export async function withFileLock<T>(
  path: string,
  run: () => Promise<T>,
  {
    waitMs = WAIT_MS,
    removeFile = removeLockFile,
    openNewFile = openNewLockFile,
    heartbeatMs,
  }: {
    waitMs?: number;
    /** How lock files are deleted; a test slows it to widen the gap a takeover must close. */
    removeFile?: RemoveFile;
    /** How lock files are created; a test fails it the way Windows does mid-delete. */
    openNewFile?: OpenNewFile;
    heartbeatMs?: number;
  } = {},
): Promise<{ locked: true; value: T } | { locked: false }> {
  const held = await acquire(path, waitMs, { openNewFile, removeFile });
  if (held === null) return { locked: false };
  const heartbeat = heartbeatMs
    ? setInterval(() => {
        void utimes(path, new Date(), new Date()).catch((cause: unknown) =>
          log.debug("[pond file lock] heartbeat failed", path, cause),
        );
      }, heartbeatMs)
    : null;
  heartbeat?.unref();
  try {
    return { locked: true, value: await run() };
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    await removeIfStill(path, held, removeFile);
  }
}
