import { join } from "node:path";
import type { JsonValue } from "@pond/schema/json";
import log from "electron-log/main.js";
import { z } from "zod";
import { guestLibrary } from "../../../database/guest";
import { openLibraryIndex } from "../../../db";
import { PondError } from "../../../lib/pond-error";
import type { OperationPorts } from "../../../native/rpc";
import { libraryPaths, mcpPaths } from "../../../paths";
import { mutationsSettled } from "../../executor";
import {
  holderFile,
  holdLibrary,
  LibraryTakenError,
} from "../../library-holder";
import type { LibraryHolder } from "../../library-holder";
import { getPrefs } from "../../prefs";
import { currentLibraryId } from "../../prefs-scope";
import { MCP_ACCESS_OFF } from "../mcp-access";
import { listOperations } from "../operation-gateway";
import { pondOperationCatalog, registerPondOperations } from "../operations";
import type { PondReply } from "./app-client";
import {
  indexState,
  readLibrary,
  selectLibrary,
  STALE_INDEX,
} from "./libraries";
import type { OperationRuntime } from "./operation-tools";

/** An edit takes milliseconds, so a longer wait means another agent's edit is stuck. */
const HOLDER_WAIT_MS = 10_000;

let ports: Promise<OperationPorts> | undefined;

/**
 * The same handlers the app's window runs, loaded here without it. Only the ones that
 * read and organize: saving a link needs the app to fetch the page.
 */
async function loadOperationPorts(): Promise<OperationPorts> {
  const [
    { nativeOperations },
    { agentOperationsForQueries },
    { bulkQueries },
    { foldersQueries },
    { savedViewsQueries },
    { tagGroupsQueries },
    { tagsQueries },
    { tagSaveIds },
  ] = await Promise.all([
    import("../../../native/operations"),
    import("../../../ipc/queries/agent-operations"),
    import("../../../ipc/queries/bulk"),
    import("../../../ipc/queries/folders"),
    import("../../../ipc/queries/saved-views"),
    import("../../../ipc/queries/tag-groups"),
    import("../../../ipc/queries/tags"),
    import("../../tags"),
  ]);
  /** A `Pond --mcp` process that already registered the app's operations keeps them. */
  if (pondOperationCatalog().operations.length === 0) {
    registerPondOperations({
      operations: agentOperationsForQueries({
        ...bulkQueries,
        ...foldersQueries,
        ...savedViewsQueries,
        ...tagGroupsQueries,
        ...tagsQueries,
      }),
      libraryId: currentLibraryId,
    });
  }
  return nativeOperations(getPrefs, tagSaveIds);
}

function refused(reason: string, error: string) {
  return { reason, error };
}

/**
 * An agent's edit ends in moments, so waiting helps. Pond's window or server keeps a
 * Library for as long as it is open, so the caller needs the person, not a retry.
 */
function heldElsewhere(by: LibraryHolder) {
  if (by.host === "agent")
    return refused(
      "library_busy",
      "Another agent is editing this Library. Try again in a moment.",
    );
  return refused(
    "library_held",
    by.host === "server"
      ? `A Pond server (process ${by.pid}) has this Library open and keeps it. Waiting won't help. Ask the person to stop that server, or to send the change through it.`
      : `Pond (process ${by.pid}) has this Library open and keeps it. Waiting won't help. Ask the person to select this Library in Pond, then run this without library.`,
  );
}

const Refusal = z.object({ reason: z.string(), error: z.string() });

/** Reads take a private copy of the index, so they need no hold and never wait for an editor. */
async function readClosedLibrary(
  id: string,
  call: (ports: OperationPorts) => Promise<JsonValue>,
): Promise<PondReply> {
  let reply: PondReply | undefined;
  const result = await readLibrary(id, async () => {
    try {
      reply = {
        ok: true,
        data: await call(await (ports ??= loadOperationPorts())),
      };
    } catch (error) {
      if (!(error instanceof PondError)) throw error;
      reply = refused(error.code, error.message);
    }
    return { content: [] };
  });
  if (reply) return reply;
  const [first] = result.content;
  return (
    refusalIn(first?.type === "text" ? first.text : "null") ??
    refused("operation_failed", "Could not read this Library.")
  );
}

function refusalIn(text: string) {
  try {
    return Refusal.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

async function isRead(operation: string): Promise<boolean> {
  await (ports ??= loadOperationPorts());
  const { libraryOperations } = await import("../../../native/operations");
  return (
    libraryOperations().find((entry) => entry.name === operation)?.access ===
    "read"
  );
}

async function closedLibrary(id: string) {
  const entry = await selectLibrary(id);
  if ("content" in entry)
    return refused(
      "library_unknown",
      "Call list_libraries and choose a Library id from the list.",
    );
  if (!entry.info.available)
    return refused(
      "library_unavailable",
      "Ask the person to make this Library available on this computer.",
    );
  if (!entry.info.indexed)
    return refused(
      "library_unindexed",
      "Ask the person to open this Library in Pond once on this computer.",
    );
  return entry;
}

/**
 * Runs `call` against a Library that no window has open: holds it so no other process on
 * this computer edits it meanwhile, opens its index, and closes both when the edit is done.
 */
async function inClosedLibrary(
  id: string,
  waitMs: number,
  call: (ports: OperationPorts) => Promise<JsonValue>,
): Promise<PondReply> {
  const entry = await closedLibrary(id);
  if ("error" in entry) return entry;
  const { appData, indexesDir } = mcpPaths();
  const paths = libraryPaths(appData, entry.path, id);
  const hold = await holdLibrary(holderFile(paths), "agent", { waitMs });
  if (!hold.held) return heldElsewhere(hold.by);
  try {
    if (indexState(join(indexesDir, `${id}.db`), paths).stale)
      return refused("library_index_stale", STALE_INDEX);
    const { db } = await openLibraryIndex(paths, { recover: true });
    try {
      return await guestLibrary.run(
        {
          paths,
          db,
          library: { id, name: entry.info.name },
          lost: hold.lost,
        },
        async () => {
          try {
            return {
              ok: true,
              data: await call(await (ports ??= loadOperationPorts())),
            };
          } finally {
            await mutationsSettled();
          }
        },
      );
    } finally {
      db.$raw.close();
    }
  } catch (error) {
    if (error instanceof LibraryTakenError || hold.lost())
      return refused(
        "library_taken",
        "Pond opened this Library during the change and put it back as it was. Run it again: Pond has the Library now.",
      );
    if (error instanceof PondError) return refused(error.code, error.message);
    log.error("[pond mcp] an edit in a closed Library failed", error);
    return refused(
      "operation_failed",
      "Could not complete the change. Check Library permissions and try again.",
    );
  } finally {
    hold.release();
  }
}

/** Runs operations in a Library other than the selected one, in this process, with no window. */
export function directRuntime(
  id: string,
  { waitMs = HOLDER_WAIT_MS }: { waitMs?: number } = {},
): OperationRuntime {
  return {
    async denied(group) {
      const entry = await selectLibrary(id);
      if ("content" in entry) return MCP_ACCESS_OFF.search;
      return group === "edit" && !entry.info.access.edit
        ? MCP_ACCESS_OFF.edit
        : null;
    },
    async list() {
      const entry = await closedLibrary(id);
      if ("error" in entry) return entry;
      await (ports ??= loadOperationPorts());
      const { libraryOperations } = await import("../../../native/operations");
      return { ok: true, data: listOperations(libraryOperations()) };
    },
    preview: (request) =>
      inClosedLibrary(id, waitMs, (run) => run.preview(request)),
    run: async (request) =>
      (await isRead(request.operation))
        ? readClosedLibrary(id, (run) => run.run(request))
        : inClosedLibrary(id, waitMs, (run) => run.run(request)),
  };
}
