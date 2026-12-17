import {
  constants,
  copyFileSync,
  mkdtempSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import Database from "better-sqlite3";
import { wrapSqlite } from "../../../database/client";
import { guestLibrary } from "../../../database/guest";
import { registerPondFunctions } from "../../../database/pond-schema";
import { readLibraryId } from "../../../lib/library-id";
import { libraryPaths, resolvePaths } from "../../../paths";
import { listRecentLibraries } from "../../recent-libraries";
import { loadSqliteVec } from "../../vec-index";

const knownIds = new Map<string, string>();

async function switcher() {
  const { appData, libraryRoot, indexesDir } = resolvePaths();
  const entries = await listRecentLibraries(
    join(appData, "recent-libraries.json"),
    libraryRoot,
  );
  return entries.map(({ path, name, active, lastOpened, available }) => {
    let current: string | null = null;
    try {
      current = readLibraryId(path);
    } catch {
      available = false;
    }
    if (
      current === "." ||
      current === ".." ||
      (current && /[/\\\0]/.test(current))
    )
      current = null;
    if (current) knownIds.set(path, current);
    const id = current ?? knownIds.get(path) ?? null;
    const indexed =
      !!id &&
      !!statSync(join(indexesDir, id + ".db"), {
        throwIfNoEntry: false,
      })?.isFile();
    return {
      path,
      info: {
        id,
        name,
        open: active,
        available: available && !!current,
        indexed,
        lastOpened,
      },
    };
  });
}

export async function listLibraries() {
  return { libraries: (await switcher()).map(({ info }) => info) };
}

function failure(reason: string, error: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ reason, error }) }],
  };
}

export async function readLibrary(
  id: string,
  run: () => CallToolResult | Promise<CallToolResult>,
): Promise<CallToolResult> {
  const matches = (await switcher()).filter(({ info }) => info.id === id);
  if (matches.length > 1)
    return failure(
      "library_ambiguous",
      "More than one Library has this id. Ask the person to remove the duplicate from the switcher.",
    );
  const [entry] = matches;
  if (!entry)
    return failure(
      "library_unknown",
      "Call list_libraries and choose a Library id from the list.",
    );
  const { path, info } = entry;
  if (!info.available)
    return failure(
      "library_unavailable",
      "Ask the person to make this Library available on this Mac.",
    );
  if (!info.indexed)
    return failure(
      "library_unindexed",
      "Ask the person to open this Library in Pond once on this Mac.",
    );
  const paths = libraryPaths(resolvePaths().appData, path, id);
  const index = paths.indexDb;
  const wal = index + "-wal";
  const dbStat = statSync(index, { throwIfNoEntry: false });
  const walStat = statSync(wal, { throwIfNoEntry: false });
  const lastWrite = Math.max(
    dbStat?.mtimeMs ?? 0,
    walStat?.size ? walStat.mtimeMs : 0,
  );
  if (
    !dbStat?.size ||
    [path, paths.savesDir, paths.trashDir, paths.libraryMetadata].some(
      (file) =>
        (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > lastWrite,
    )
  )
    return staleIndex();

  /** SQLite can create shared memory even for a readonly WAL connection. Keep recovery and sidecars private. */
  const dir = mkdtempSync(join(paths.cache, "mcp-index-"));
  const copy = join(dir, "index.db");
  let sqlite: Database.Database | undefined;
  try {
    try {
      copyFileSync(index, copy, constants.COPYFILE_FICLONE);
      if (walStat?.size)
        copyFileSync(wal, copy + "-wal", constants.COPYFILE_FICLONE);
      if (
        statSync(index).ctimeMs !== dbStat.ctimeMs ||
        statSync(wal, { throwIfNoEntry: false })?.ctimeMs !== walStat?.ctimeMs
      ) {
        return failure(
          "library_busy",
          "The index changed during the read. Try again.",
        );
      }
    } catch {
      return failure(
        "library_index_unavailable",
        "Could not copy the index. Check disk space and try again.",
      );
    }
    try {
      sqlite = new Database(copy, { readonly: true, fileMustExist: true });
      registerPondFunctions(sqlite);
      loadSqliteVec(sqlite);
      sqlite.prepare("SELECT id, inbox_state FROM saves LIMIT 0").all();
    } catch {
      return staleIndex();
    }
    return await guestLibrary.run(
      { paths, db: wrapSqlite(sqlite), library: { id, name: info.name } },
      run,
    );
  } finally {
    sqlite?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function staleIndex() {
  return failure(
    "library_index_stale",
    "The index is out of date. Ask the person to open this Library in Pond once on this Mac.",
  );
}
