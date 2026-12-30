/**
 * What a Pond server answers on this computer's per-user socket, the one the app listens on
 * when it holds the Library. An agent's MCP server sends its edits there instead of being
 * refused, and the browser extension's saves arrive there instead of waiting in a folder.
 * The socket takes no token: only this user's processes can open it.
 */
import type { ApiOperationRequest } from "@pond/schema/api";
import type { JsonValue } from "@pond/schema/json";
import type { NativeResponse } from "@pond/schema/native";
import { z } from "zod";
import type { OperationCatalog, PondOperation } from "./core/agent/operations";
import { PondError } from "./lib/pond-error";
import { dispatchNative } from "./native/rpc";
import type { NativePorts, OperationPorts } from "./native/rpc";
import { SERVER_OPERATIONS } from "./server-operations";

/**
 * The Save edits a server already makes for a connected app at `/api/v2/saves/…`: tags added
 * or removed, a rating, a favorite, a note, Trash and restore, and filing in a Folder.
 * An agent's operation is answered only where it is one of those.
 */
const LOCAL_SAVE_EDITS = ["saves.bulkEdit", "folders.addSaves"] as const;

const BulkKind = z.object({
  operation: z.object({ kind: z.string(), mode: z.string().optional() }),
});

/** The part of `saves.bulkEdit` a server has no route for, or null when it has one. */
function unofferedBulkEdit(args: ApiOperationRequest["arguments"]) {
  const parsed = BulkKind.safeParse(args);
  /** Left to the operation's own schema, which says what is wrong. */
  if (!parsed.success) return null;
  const { kind, mode } = parsed.data.operation;
  if (kind === "tags") return mode === "replace" ? "replacing tags" : null;
  return ["rating", "favorite", "notes", "trash", "untrash"].includes(kind)
    ? null
    : `the ${kind} edit`;
}

/** What a server won't do for a local caller, in the caller's words, or null when it will. */
export function localEditRefusal(request: ApiOperationRequest): string | null {
  const offered: ReadonlyArray<string> = [
    ...SERVER_OPERATIONS,
    ...LOCAL_SAVE_EDITS,
  ];
  if (!offered.includes(request.operation)) return request.operation;
  return request.operation === "saves.bulkEdit"
    ? unofferedBulkEdit(request.arguments)
    : null;
}

/** `library_held` is what an agent already gets for a Library a server keeps, and is told to pass on. */
function refuse(what: string, pid: number): never {
  throw new PondError(
    "library_held",
    `A Pond server (process ${pid}) has this Library open and doesn't offer ${what}. Waiting won't help. Ask the person to stop that server, then run this again.`,
  );
}

/**
 * The server's operations for local callers. `inner` runs the ones it offers with the
 * same access checks, previews and counts the app gives an agent.
 */
export function serverOperationPorts(
  inner: OperationPorts,
  pid: number = process.pid,
): OperationPorts {
  const offered = (request: ApiOperationRequest) => {
    const refusal = localEditRefusal(request);
    if (refusal) refuse(refusal, pid);
  };
  return {
    /** A file is saved through the Library's `requests` folder, which this server empties. */
    saveFile: async () => refuse("saving a file directly", pid),
    list: () => inner.list(),
    async preview(request) {
      offered(request);
      return inner.preview(request);
    },
    async run(request) {
      offered(request);
      return inner.run(request);
    },
  };
}

/** The operations behind `serverOperationPorts`: the server's own list and the Save edits above. */
export function localEditCatalog(
  server: ReadonlyArray<PondOperation>,
  saveEdits: ReadonlyArray<PondOperation>,
  libraryId: () => string,
): OperationCatalog {
  const names: ReadonlyArray<string> = LOCAL_SAVE_EDITS;
  return {
    operations: [
      ...server,
      ...saveEdits.filter((operation) => names.includes(operation.name)),
    ],
    libraryId,
  };
}

/**
 * The requests a server answers. The extension's saves are taken as the app takes them.
 * Nothing that needs a window, a sign-in or the app's memory is offered.
 */
export type ServerNativePorts = Pick<
  NativePorts,
  | "appVersion"
  | "libraryInfo"
  | "capture"
  | "captureStatus"
  | "enqueue"
  | "saveLookup"
  | "foldersList"
  | "tagsList"
  | "extensionSettings"
  | "operations"
>;

const RequestType = z.object({ type: z.string() });

export function serverNativeDispatch(
  ports: ServerNativePorts,
): (raw: JsonValue) => Promise<NativeResponse> {
  const { capture } = ports;
  const all: NativePorts = {
    ...ports,
    /** A server has no window to hand a capture to a Fish in, so the save is kept and the Fish is left out. */
    ...(capture && { capture: (draft, cookies) => capture(draft, cookies) }),
    sessionPending: () => null,
    sessionImport: unreachable,
  };
  return async (raw) => {
    const type = RequestType.safeParse(raw).data?.type;
    /** The one request with no "unavailable" answer of its own: a sign-in belongs to the app. */
    if (type === "session.import") {
      return { ok: false, error: "session_import_unavailable" };
    }
    return dispatchNative(raw, all);
  };
}

function unreachable(): never {
  throw new Error("A Pond server doesn't answer this request.");
}
