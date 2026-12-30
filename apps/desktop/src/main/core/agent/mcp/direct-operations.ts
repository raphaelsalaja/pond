import type { ApiOperationRequest } from "@pond/schema/api";
import type { JsonValue } from "@pond/schema/json";
import type { NativeOperationRun } from "@pond/schema/native";
import log from "electron-log/main.js";
import { z } from "zod";
import { PondError } from "../../../lib/pond-error";
import type { OperationPorts } from "../../../native/rpc";
import { mcpPaths } from "../../../paths";
import { editLibrary, libraryHandle } from "../../library-handle";
import type { LibraryHolder } from "../../library-holder";
import { getPrefs } from "../../prefs";
import { currentLibraryId } from "../../prefs-scope";
import { MCP_ACCESS_OFF } from "../mcp-access";
import { listOperations } from "../operation-gateway";
import { pondOperationCatalog, registerPondOperations } from "../operations";
import { previewOnServer, runOnServer } from "./app-client";
import type { PondReply } from "./app-client";
import { readLibrary, selectLibrary, STALE_INDEX } from "./libraries";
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
      ? `A Pond server (process ${by.pid}) has this Library open and can't be reached from here. Waiting won't help. Ask the person to stop that server, or to restart it.`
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
  /** Sends the same request to the Pond server that keeps the Library. Null when it can't be reached. */
  forward: () => Promise<PondReply | null>,
): Promise<PondReply> {
  const entry = await closedLibrary(id);
  if ("error" in entry) return entry;
  const library = libraryHandle(
    mcpPaths().appData,
    entry.path,
    id,
    entry.info.name,
  );
  try {
    const edit = await editLibrary(
      library,
      { host: "agent", waitMs },
      async () => call(await (ports ??= loadOperationPorts())),
    );
    if (edit.ok) return { ok: true, data: edit.value };
    if (edit.reason === "held") {
      /** A server keeps its Library, so the edit goes to it. Its answer is the edit's answer. */
      const passed = edit.by.host === "server" ? await forward() : null;
      return passed ?? heldElsewhere(edit.by);
    }
    if (edit.reason === "stale")
      return refused("library_index_stale", STALE_INDEX);
    return refused(
      "library_taken",
      "Pond opened this Library during the change and put it back as it was. Run it again: Pond has the Library now.",
    );
  } catch (error) {
    if (error instanceof PondError) return refused(error.code, error.message);
    log.error("[pond mcp] an edit in a closed Library failed", error);
    return refused(
      "operation_failed",
      "Could not complete the change. Check Library permissions and try again.",
    );
  }
}

/** How an edit reaches the Pond server that keeps a Library. Each answers null when no server listens. */
export interface ServerLink {
  preview: (
    libraryId: string,
    request: ApiOperationRequest,
  ) => Promise<PondReply | null>;
  run: (request: NativeOperationRun) => Promise<PondReply | null>;
}

/** Runs operations in a Library other than the selected one, in this process, with no window. */
export function directRuntime(
  id: string,
  {
    waitMs = HOLDER_WAIT_MS,
    server = { preview: previewOnServer, run: runOnServer },
  }: { waitMs?: number; server?: ServerLink } = {},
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
      inClosedLibrary(
        id,
        waitMs,
        (run) => run.preview(request),
        () => server.preview(id, request),
      ),
    run: async (request) =>
      (await isRead(request.operation))
        ? readClosedLibrary(id, (run) => run.run(request))
        : inClosedLibrary(
            id,
            waitMs,
            (run) => run.run(request),
            () => server.run(request),
          ),
  };
}
