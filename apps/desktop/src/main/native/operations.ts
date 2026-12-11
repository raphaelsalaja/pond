import { createHash } from "node:crypto";
import type { Prefs } from "@pond/schema";
import type { ApiOperationRequest } from "@pond/schema/api";
import { z } from "zod";
import { ReversibleBulkEditSchema } from "../../shared/bulk-contracts";
import { MCP_ACCESS_OFF } from "../core/agent/mcp-access";
import {
  listOperations,
  previewOperation,
  runOperation,
} from "../core/agent/operation-gateway";
import { pondOperationCatalog } from "../core/agent/operations";
import type { PondOperation } from "../core/agent/operations";
import { withMutationScope } from "../core/executor";
import { PondError } from "../lib/pond-error";
import type { OperationPorts } from "./rpc";

const LARGE_SELECTION = 100;

function libraryOperations() {
  return pondOperationCatalog().operations.flatMap(
    (entry): Array<PondOperation> => {
      switch (entry.libraryEffect) {
        case "libraryRead":
        case "tagName":
        case "tagSource":
        case "saveIds":
          return [entry];
        case "bulkEdit":
          return [
            {
              ...entry,
              inputSchema: ReversibleBulkEditSchema,
              description:
                "Edit selected Saves, move them to the Trash or restore them.",
            },
          ];
        default:
          return [];
      }
    },
  );
}

export function nativeOperations(
  readPrefs: () => Promise<Prefs>,
  tagSaveIds: (name: string) => Promise<Array<string>>,
): OperationPorts {
  async function searchAccess() {
    const { agent } = await readPrefs();
    if (!agent.mcpSearch)
      throw new PondError("forbidden", MCP_ACCESS_OFF.search);
    return agent;
  }

  async function authorize(request: ApiOperationRequest) {
    const agent = await searchAccess();
    const entry = libraryOperations().find(
      (item) => item.name === request.operation,
    );
    if (!entry)
      throw new PondError(
        "operation_not_found",
        `No MCP operation is named ${request.operation}.`,
      );
    if (entry.access === "review" && !agent.mcpEdit)
      throw new PondError("forbidden", MCP_ACCESS_OFF.edit);
    const parsed = entry.inputSchema.safeParse(request.arguments);
    if (!parsed.success)
      throw new PondError("invalid_request", z.prettifyError(parsed.error));
    return entry;
  }

  async function selection(entry: PondOperation, request: ApiOperationRequest) {
    const effect = entry.libraryEffect;
    const args = request.arguments;
    if (effect === "tagName" || effect === "tagSource") {
      const tag = z
        .string()
        .trim()
        .min(1)
        .safeParse(effect === "tagName" ? args.name : args.from);
      if (!tag.success)
        throw new PondError("invalid_request", "Enter a tag name.");
      const ids = await tagSaveIds(tag.data);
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
    async list() {
      await searchAccess();
      return listOperations(libraryOperations());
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
        return {
          ...previewOperation(request, scope),
          count,
          largeSelection: count >= LARGE_SELECTION,
        };
      });
    },
    async run(request) {
      const entry = await authorize(request);
      if (entry.access === "read") return runOperation(request, "mcp");
      return withMutationScope(async () => {
        const { scope, count } = await selection(entry, request);
        if (
          (count >= LARGE_SELECTION || request.expectedCount !== undefined) &&
          request.expectedCount !== count
        ) {
          throw new PondError(
            "invalid_request",
            `This edit selects ${count} Saves. Check the selection and supply its expectedCount.`,
          );
        }
        await authorize(request);
        return runOperation(request, scope);
      });
    },
  };
}
