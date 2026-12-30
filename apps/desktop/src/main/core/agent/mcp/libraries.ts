import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { libraryAccess } from "../../../../shared/mcp-access";
import { PondError } from "../../../lib/pond-error";
import { mcpPaths } from "../../../paths";
import { isLibraryIndexed, knownLibraries } from "../../known-libraries";
import {
  forgetLibrarySnapshot,
  libraryHandle,
  readLibrary as readClosed,
} from "../../library-handle";
import { holderFile, readHolder } from "../../library-holder";
import { pendingRequests } from "../../library-sync/publish-request";
import { readAgentPrefs } from "../../prefs";
import { MCP_ACCESS_OFF } from "../mcp-access";

async function switcher() {
  const paths = mcpPaths();
  const agent = await readAgentPrefs().catch(() => null);
  if (!agent) return [];
  return (await knownLibraries(paths)).flatMap((library) => {
    const { id, path } = library;
    const access = libraryAccess(agent, id);
    if (!access.search) return [];
    return {
      path,
      info: {
        id,
        access,
        name: library.name,
        open: library.open,
        available: library.available,
        indexed: isLibraryIndexed(paths, id),
        /** What is editing the Library on this computer right now: Pond's window, `Pond --server`, or an agent. */
        heldBy: id
          ? (readHolder(
              holderFile({ indexesDir: paths.indexesDir, libraryId: id }),
            )?.host ?? null)
          : null,
        lastOpened: library.lastOpened,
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
  "This Library changed since Pond last opened it on this computer, so the local index may be out of date. Ask the person to open it in Pond on this computer.";
