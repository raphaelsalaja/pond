import { createHash } from "node:crypto";
import type { Prefs } from "@pond/schema";
import type { ApiOperationRequest } from "@pond/schema/api";
import { z } from "zod";
import {
  ReversibleBulkEditSchema,
  SetDerivedSchema,
  TagNameSchema,
  TagSelectionSchema,
} from "../../shared/bulk-contracts";
import { libraryAccess } from "../../shared/mcp-access";
import type { LibraryAccess } from "../../shared/mcp-access";
import { MCP_ACCESS_OFF } from "../core/agent/mcp-access";
import {
  listOperations,
  previewOperation,
  runOperation,
} from "../core/agent/operation-gateway";
import { pondOperationCatalog } from "../core/agent/operations";
import type { OperationCatalog, PondOperation } from "../core/agent/operations";
import { withMutationScope } from "../core/executor";
import { validateCaptureFile } from "../core/library-sync/publish-request";
import { PondError } from "../lib/pond-error";
import type { OperationPorts } from "./rpc";

const LARGE_SELECTION = 100;

/** The operations an MCP client may run: the ones whose effect on the Library Pond can count and review. */
export function libraryOperations(catalog = pondOperationCatalog()) {
  return catalog.operations.flatMap((entry): Array<PondOperation> => {
    switch (entry.libraryEffect) {
      case "libraryRead":
      case "links":
      case "tagName":
      case "tagSource":
      case "saveIds":
      case "derivedItems":
        return [entry];
      case "bulkEdit":
        return [
          {
            ...entry,
            inputSchema: ReversibleBulkEditSchema,
            description:
              "Edit tags, apply suggested tags, set a rating, change favorite status or replace notes on selected Saves. Update their Inbox state, snooze them, move them to the Trash or restore them.",
          },
        ];
      default:
        return [];
    }
  });
}

function requireEdit(access: LibraryAccess) {
  if (!access.edit) throw new PondError("forbidden", MCP_ACCESS_OFF.edit);
}

export function nativeOperations(
  readPrefs: () => Promise<Prefs>,
  tagSaveIds: (
    names: string | Array<string>,
    to?: string,
  ) => Promise<Array<string>>,
  /** The operations to answer with, when they aren't the ones registered for the process. */
  catalog: () => OperationCatalog = pondOperationCatalog,
): OperationPorts {
  async function searchAccess() {
    const { agent } = await readPrefs();
    const access = libraryAccess(agent, catalog().libraryId());
    if (!access.search) throw new PondError("forbidden", MCP_ACCESS_OFF.search);
    return access;
  }

  const checkAccess = async () => requireEdit(await searchAccess());

  async function authorize(request: ApiOperationRequest) {
    const agent = await searchAccess();
    const entry = libraryOperations(catalog()).find(
      (item) => item.name === request.operation,
    );
    if (!entry)
      throw new PondError(
        "operation_not_found",
        `No MCP operation is named ${request.operation}.`,
      );
    if (entry.access === "review") requireEdit(agent);
    const parsed = entry.inputSchema.safeParse(request.arguments);
    if (!parsed.success)
      throw new PondError("invalid_request", z.prettifyError(parsed.error));
    return entry;
  }

  async function selection(entry: PondOperation, request: ApiOperationRequest) {
    const effect = entry.libraryEffect;
    const args = request.arguments;
    if (effect === "derivedItems") {
      return { count: SetDerivedSchema.parse(args).items.length, scope: "mcp" };
    }
    if (effect === "links" && Array.isArray(args.urls))
      return { count: args.urls.length, scope: "mcp" };
    if (effect === "tagName" || effect === "tagSource") {
      const tag = TagSelectionSchema.safeParse(
        effect === "tagName" ? args.name : args.from,
      );
      if (!tag.success)
        throw new PondError("invalid_request", "Enter a tag name.");
      const to =
        entry.name === "tags.merge" ? TagNameSchema.parse(args.to) : undefined;
      const ids = await tagSaveIds(tag.data, to);
      return {
        count: ids.length,
        scope:
          "mcp:tags:" +
          createHash("sha256").update(JSON.stringify(ids)).digest("hex"),
      };
    }
    const ids = z
      .array(z.string())
      .safeParse(effect === "bulkEdit" ? args.ids : args.saveIds);
    if (!ids.success)
      throw new PondError("invalid_request", "Provide Save IDs.");
    return { count: new Set(ids.data).size, scope: "mcp" };
  }

  return {
    async saveFile(libraryId, filePath) {
      await checkAccess();
      await validateCaptureFile(filePath);
      const { createManualSave } = await import("../core/manual-import");
      await checkAccess();
      if (catalog().libraryId() !== libraryId)
        throw new PondError(
          "library_mismatch",
          "The open Library changed. Try again.",
        );
      const result = await createManualSave({
        filePaths: [filePath],
        importedFrom: "files",
        inboxChannel: "captures",
      });
      if (!result.ok) throw new PondError("operation_failed", result.error);
      return { id: result.id };
    },
    async list() {
      await searchAccess();
      return listOperations(libraryOperations(catalog()));
    },
    async preview(request) {
      const entry = await authorize(request);
      if (entry.access === "read")
        throw new PondError(
          "invalid_request",
          "Read operations do not need a preview.",
        );
      return withMutationScope(async () => {
        const { scope, count } = await selection(entry, request);
        const preview = {
          ...previewOperation(request, scope, undefined, catalog()),
          count,
          largeSelection: count >= LARGE_SELECTION,
        };
        return entry.libraryEffect === "links"
          ? { ...preview, unit: "links" }
          : preview;
      });
    },
    async run(request) {
      const entry = await authorize(request);
      if (entry.access === "read")
        return runOperation(request, "mcp", undefined, catalog());
      const links = entry.libraryEffect === "links";
      const apply = async () => {
        const { scope, count } = await selection(entry, request);
        if (
          (count >= LARGE_SELECTION || request.expectedCount !== undefined) &&
          request.expectedCount !== count
        ) {
          throw new PondError(
            "invalid_request",
            `This edit selects ${count} ${links ? "links" : "Saves"}. Check the selection and supply its expectedCount.`,
          );
        }
        await checkAccess();
        return runOperation(request, scope, checkAccess, catalog());
      };
      /** Link batches take the mutation lock per Save, after resolving short links. */
      return links ? apply() : withMutationScope(apply);
    },
  };
}
