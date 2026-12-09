import { randomUUID } from "node:crypto";
import { open, readFile, rm, stat } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

const RETRY_MS = 20;
const WAIT_MS = 10_000;
/** A write takes milliseconds; a lock this old was left by a process that died mid-write. */
const STALE_MS = 30_000;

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

/** Removes the file only if it still holds `text`, so a lock taken meanwhile survives. */
async function removeIfStill(path: string, text: string): Promise<void> {
  const current = await readFile(path, "utf8").catch(() => null);
  if (current === text) await rm(path, { force: true });
}

/** The lock's text once this process holds it, or null when the wait ran out. */
async function acquire(path: string, waitMs: number): Promise<string | null> {
  const deadline = Date.now() + waitMs;
  const text = `${process.pid} ${randomUUID()}`;
  for (;;) {
    try {
      const handle = await open(path, "wx");
      try {
        await handle.writeFile(text, "utf8");
      } finally {
        await handle.close();
      }
      return text;
    } catch (cause) {
      if (errorCode(cause) !== "EEXIST") throw cause;
    }
    const stale = await staleText(path);
    if (stale !== null) {
      await removeIfStill(path, stale);
      continue;
    }
    if (Date.now() >= deadline) return null;
    await sleep(RETRY_MS);
  }
}

/**
 * Runs `run` while this process holds the lock file at `path`, or reports
 * that another process kept it past `waitMs`. Pond and every
 * `Pond --mcp` server take the same lock before they touch a Library's
 * `memory/`, so two processes never read and rewrite one file at once.
 */
export async function withMemoryLock<T>(
  path: string,
  run: () => Promise<T>,
  waitMs = WAIT_MS,
): Promise<{ locked: true; value: T } | { locked: false }> {
  const held = await acquire(path, waitMs);
  if (held === null) return { locked: false };
  try {
    return { locked: true, value: await run() };
  } finally {
    await removeIfStill(path, held);
  }
}
