import { statSync } from "node:fs";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { libraryAccess } from "../../../../shared/mcp-access";
import { readLibraryId } from "../../../lib/library-id";
import { PondError } from "../../../lib/pond-error";
import { mcpPaths } from "../../../paths";
import {
  forgetLibrarySnapshot,
  libraryHandle,
  readLibrary as readClosed,
} from "../../library-handle";
import { holderFile, readHolder } from "../../library-holder";
import { pendingRequests } from "../../library-sync/publish-request";
import { readAgentPrefs } from "../../prefs";
import { listRecentLibraries } from "../../recent-libraries";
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
  /** Named here, not through the handle: making a handle creates the Library's cache folders. */
  if (info.open || !info.available || !info.indexed)
    forgetLibrarySnapshot({ indexDb: join(indexesDir, id + ".db") });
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
  const read = await readClosed(
    libraryHandle(appData, path, id, info.name),
    run,
  );
  if (read.ok) return read.value;
  if (read.reason === "busy")
    return failure(
      "library_busy",
      "The index changed during the read. Try again.",
    );
  if (read.reason === "unavailable")
    return failure(
      "library_index_unavailable",
      "Could not copy the index. Check disk space and try again.",
    );
  return failure("library_index_stale", STALE_INDEX);
}

export const STALE_INDEX =
  "The local index may be out of date. Open this Library in Pond on this computer to pick up changes from another computer.";
