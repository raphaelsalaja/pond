import {
  constants,
  copyFileSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import Database from "better-sqlite3";
import { libraryAccess } from "../../../../shared/mcp-access";
import { wrapSqlite } from "../../../database/client";
import { guestLibrary } from "../../../database/guest";
import { registerPondFunctions } from "../../../database/pond-schema";
import { readLibraryId } from "../../../lib/library-id";
import { PondError } from "../../../lib/pond-error";
import { libraryPaths, mcpPaths } from "../../../paths";
import type { PondPaths } from "../../../paths";
import { isProcessAlive } from "../../../single-instance";
import { holderFile, readHolder } from "../../library-holder";
import { pendingRequests } from "../../library-sync/publish-request";
import { readAgentPrefs } from "../../prefs";
import { listRecentLibraries } from "../../recent-libraries";
import { loadSqliteVec } from "../../vec-index";
import { MCP_ACCESS_OFF } from "../mcp-access";

const knownIds = new Map<string, string>();

async function switcher() {
  const { appData, libraryRoot, indexesDir } = mcpPaths();
  const entries = await listRecentLibraries(
    join(appData, "recent-libraries.json"),
    libraryRoot,
  );
  const agent = await readAgentPrefs().catch(() => null);
  if (!agent) return [];
  return entries.flatMap(({ path, name, active, lastOpened, available }) => {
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
    const access = libraryAccess(agent, id);
    if (!access.search) return [];
    const indexed =
      !!id &&
      !!statSync(join(indexesDir, id + ".db"), {
        throwIfNoEntry: false,
      })?.isFile();
    return {
      path,
      info: {
        id,
        access,
        name,
        open: active,
        available: available && !!current,
        indexed,
        /** What is editing the Library on this computer right now: Pond's window, `Pond --server`, or an agent. */
        heldBy: id
          ? (readHolder(holderFile({ indexesDir, libraryId: id }))?.host ??
            null)
          : null,
        lastOpened,
      },
    };
  });
}

export async function listLibraries() {
  const libraries = await Promise.all(
    (await switcher()).map(async ({ path, info }) => ({
      ...info,
      pending: info.available
        ? await pendingRequests(path).catch(() => null)
        : null,
    })),
  );
  return libraries.length ? { libraries } : { error: MCP_ACCESS_OFF.search };
}

function failure(reason: string, error: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ reason, error }) }],
  };
}

interface Snapshot {
  dir: string;
  version: string;
  readers: number;
}

const snapshots = new Map<string, Snapshot>();
const roots = new Map<string, string>();

function snapshotRoot(cache: string) {
  const existing = roots.get(cache);
  if (existing) return existing;
  /** Other MCP hosts may still be reading their own snapshots. */
  for (const name of readdirSync(cache)) {
    const owner = /^mcp-index-(\d+)-[a-zA-Z0-9]{6}$/.exec(name);
    if (owner && !isProcessAlive(Number(owner[1])))
      rmSync(join(cache, name), { recursive: true, force: true });
  }
  const root = mkdtempSync(join(cache, `mcp-index-${process.pid}-`));
  roots.set(cache, root);
  process.once("exit", () => rmSync(root, { recursive: true, force: true }));
  return root;
}

function discard(index: string, snapshot: Snapshot) {
  if (snapshots.get(index) === snapshot) snapshots.delete(index);
  if (!snapshot.readers) rmSync(snapshot.dir, { recursive: true, force: true });
}

export async function selectLibrary(id: string) {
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
  return entry;
}

/** A disconnected desktop leaves its last Library selected. Only fall back before dispatch. */
export async function editLibrary(
  library: string | undefined,
  open: (id: string) => Promise<CallToolResult | null>,
  closed: (
    id: string,
    path: string,
    authorize: () => Promise<void>,
  ) => Promise<CallToolResult>,
): Promise<CallToolResult> {
  const id = library ?? mcpPaths().libraryId;
  const entry = await selectLibrary(id);
  if ("content" in entry) return entry;
  if (!entry.info.available)
    return failure(
      "library_unavailable",
      "Make this Library available on this computer.",
    );
  if (!entry.info.access.edit) return failure("forbidden", MCP_ACCESS_OFF.edit);
  if (entry.info.open) {
    const result = await open(id);
    if (result) return result;
  }
  let denied: CallToolResult | undefined;
  try {
    return await closed(id, entry.path, async () => {
      const current = await selectLibrary(id);
      if ("content" in current) denied = current;
      else if (!current.info.available || current.path !== entry.path)
        denied = failure(
          "library_unavailable",
          "The Library moved. Try again.",
        );
      else if (!current.info.access.edit)
        denied = failure("forbidden", MCP_ACCESS_OFF.edit);
      if (denied) throw new Error("Library access changed.");
    });
  } catch (error) {
    if (error instanceof PondError) return failure(error.code, error.message);
    return (
      denied ??
      failure(
        "operation_failed",
        "Could not complete the change. Check Library permissions and try again.",
      )
    );
  }
}

export async function readLibrary(
  id: string,
  run: () => CallToolResult | Promise<CallToolResult>,
): Promise<CallToolResult> {
  const entry = await selectLibrary(id);
  if ("content" in entry) return entry;
  const { path, info } = entry;
  const { appData, indexesDir } = mcpPaths();
  const index = join(indexesDir, id + ".db");
  let snapshot = snapshots.get(index);
  if (snapshot && (info.open || !info.available || !info.indexed))
    discard(index, snapshot);
  if (info.open) return run();
  if (!info.available)
    return failure(
      "library_unavailable",
      "Ask the person to make this Library available on this computer.",
    );
  if (!info.indexed)
    return failure(
      "library_unindexed",
      "Ask the person to open this Library in Pond once on this computer.",
    );
  const paths = libraryPaths(appData, path, id);
  const wal = index + "-wal";
  const { dbStat, walStat, version, stale } = indexState(index, paths);
  if (snapshot && (stale || snapshot.version !== version)) {
    discard(index, snapshot);
    snapshot = undefined;
  }
  if (stale) return staleIndex();

  /** SQLite can create shared memory even for a readonly WAL connection. Keep recovery and sidecars private. */
  const dir =
    snapshot?.dir ?? mkdtempSync(join(snapshotRoot(paths.cache), "read-"));
  const copy = join(dir, "index.db");
  let sqlite: Database.Database | undefined;
  if (!snapshot) {
    try {
      copyFileSync(index, copy, constants.COPYFILE_FICLONE);
      if (walStat?.size)
        copyFileSync(wal, copy + "-wal", constants.COPYFILE_FICLONE);
      if (
        statSync(index).ctimeMs !== dbStat?.ctimeMs ||
        statSync(wal, { throwIfNoEntry: false })?.ctimeMs !== walStat?.ctimeMs
      ) {
        rmSync(dir, { recursive: true, force: true });
        return failure(
          "library_busy",
          "The index changed during the read. Try again.",
        );
      }
    } catch {
      rmSync(dir, { recursive: true, force: true });
      return failure(
        "library_index_unavailable",
        "Could not copy the index. Check disk space and try again.",
      );
    }
    snapshot = { dir, version, readers: 0 };
    snapshots.set(index, snapshot);
  }
  snapshot.readers++;
  try {
    try {
      sqlite = new Database(copy, { readonly: true, fileMustExist: true });
      registerPondFunctions(sqlite);
      loadSqliteVec(sqlite);
      sqlite.prepare("SELECT id, inbox_state FROM saves LIMIT 0").all();
    } catch {
      discard(index, snapshot);
      return staleIndex();
    }
    return await guestLibrary.run(
      { paths, db: wrapSqlite(sqlite), library: { id, name: info.name } },
      run,
    );
  } finally {
    sqlite?.close();
    snapshot.readers--;
    if (snapshots.get(index) !== snapshot) discard(index, snapshot);
  }
}

/**
 * Whether the Library folder changed after the index was last written, as it does when
 * another computer's edits arrive, and a fingerprint of the index files.
 */
export function indexState(
  index: string,
  paths: Pick<
    PondPaths,
    "libraryRoot" | "savesDir" | "trashDir" | "libraryMetadata"
  >,
) {
  const dbStat = statSync(index, { throwIfNoEntry: false });
  const walStat = statSync(index + "-wal", { throwIfNoEntry: false });
  const lastWrite = Math.max(
    dbStat?.mtimeMs ?? 0,
    walStat?.size ? walStat.mtimeMs : 0,
  );
  const version = JSON.stringify([
    dbStat?.size,
    dbStat?.mtimeMs,
    walStat?.size,
    walStat?.mtimeMs,
  ]);
  const stale =
    !dbStat?.size ||
    [
      paths.libraryRoot,
      paths.savesDir,
      paths.trashDir,
      paths.libraryMetadata,
    ].some(
      (file) =>
        (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > lastWrite,
    );
  return { dbStat, walStat, version, stale };
}

export const STALE_INDEX =
  "The local index may be out of date. Open this Library in Pond on this computer to pick up changes from another computer.";

function staleIndex() {
  return failure("library_index_stale", STALE_INDEX);
}
