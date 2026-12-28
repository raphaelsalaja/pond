import { randomUUID } from "node:crypto";
import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
});

export type LibraryHolder = z.infer<typeof HolderSchema>;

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
  return holder && isProcessAlive(holder.pid) ? holder : null;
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
  | { held: true; release: () => void }
  | { held: false; by: LibraryHolder };

/**
 * Makes this process the one that edits the Library on this computer, until `release`.
 * Waits `waitMs` for a live holder to finish. With `force`, takes the Library from a
 * holder that outlasts the wait: the app must open even when an edit elsewhere hangs.
 */
export async function holdLibrary(
  file: string,
  host: LibraryHost,
  { waitMs = 0, force = false }: { waitMs?: number; force?: boolean } = {},
): Promise<LibraryHold> {
  const token = randomUUID();
  const text = JSON.stringify({ pid: process.pid, token, host });
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (create(file, text, token)) {
      return {
        held: true,
        release: () => {
          if (readText(file) === text) rmSync(file, { force: true });
        },
      };
    }
    const current = readText(file);
    if (current === null) continue;
    const holder = parse(current);
    if (!holder || !isProcessAlive(holder.pid)) {
      await clear(file, current);
      continue;
    }
    if (Date.now() >= deadline) {
      if (!force) return { held: false, by: holder };
      log.warn("[pond holder] taking the Library from a holder", holder);
      await clear(file, current);
      continue;
    }
    await sleep(RETRY_MS);
  }
}
