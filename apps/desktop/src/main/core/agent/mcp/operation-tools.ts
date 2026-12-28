import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { ApiOperationRequestSchema } from "@pond/schema/api";
import type { ApiOperationRequest } from "@pond/schema/api";
import type { NativeOperationRun } from "@pond/schema/native";
import { z } from "zod";
import { mcpPaths } from "../../../paths";
import type { McpAccessGroup } from "../mcp-access";
import { summarizeOperationResult } from "../operations";
import {
  pondOperations,
  previewPondOperation,
  runPondOperation,
} from "./app-client";
import type { PondReply } from "./app-client";
import { directRuntime } from "./direct-operations";
import { accessError, errorResult, structuredResult } from "./results";

/** Where a Library's operations run: in the running app for the selected Library, in this process for any other. */
export interface OperationRuntime {
  denied: (group: McpAccessGroup) => Promise<string | null>;
  list: () => Promise<PondReply>;
  preview: (request: ApiOperationRequest) => Promise<PondReply>;
  run: (request: NativeOperationRun) => Promise<PondReply>;
}

const pondRuntime: OperationRuntime = {
  denied: accessError,
  list: pondOperations,
  preview: previewPondOperation,
  run: runPondOperation,
};

/** The app holds the selected Library, its Undo history and its windows. Any other Library has no window to ask. */
async function libraryRuntime(library?: string): Promise<OperationRuntime> {
  if (library === undefined) return pondRuntime;
  /** Follows a switch in the app first, so the selected Library is the one the app has now. */
  await accessError("switcher");
  return library === mcpPaths().libraryId
    ? pondRuntime
    : directRuntime(library);
}

const library = z
  .string()
  .min(1)
  .optional()
  .describe(
    "Library id from list_libraries. Omit to use the selected Library. In another Library, Pond organizes Saves without opening it; saving links there goes through the save tool.",
  );

const CatalogSchema = z.array(
  z.object({
    name: z.string(),
    description: z.string(),
    access: z.enum(["read", "review"]),
    inputSchema: z.json(),
  }),
);
type CatalogEntry = z.infer<typeof CatalogSchema>[number];

const PreviewSchema = z.object({
  token: z.string(),
  libraryId: z.string(),
  expiresAt: z.number(),
  count: z.number().int().nonnegative(),
  unit: z.literal("links").optional(),
  largeSelection: z.boolean(),
});

const listInput = z.object({
  library,
  query: z
    .string()
    .optional()
    .describe(
      "Words to look for in operation names and descriptions, such as `tags` or `trash`. Omit to browse every operation.",
    ),
  operation: z
    .string()
    .optional()
    .describe("One operation's name, to read its input schema."),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

const readInput = z.strictObject({
  library,
  operation: z
    .string()
    .min(1)
    .describe("An operation name from list_operations."),
  arguments: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Arguments that match the operation's input schema."),
});

const runInput = readInput.extend({
  expectedCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      "Number of submitted links for saves.addLinks or distinct Saves for edits. Pond stops if the count differs.",
    ),
  dryRun: z
    .boolean()
    .optional()
    .describe(
      "Set true to preview any edit. Large selections always return a preview first.",
    ),
  effectsDigest: z
    .string()
    .min(1)
    .optional()
    .describe(
      "The effectsDigest from a dry run of the same operation and arguments.",
    ),
});

async function readCatalog(
  runtime: OperationRuntime,
): Promise<{ catalog: Array<CatalogEntry> } | { error: string }> {
  const reply = await runtime.list();
  if ("error" in reply) return reply;
  const parsed = CatalogSchema.safeParse(reply.data);
  return parsed.success
    ? { catalog: parsed.data }
    : { error: "This version of Pond can't list its operations. Update Pond." };
}

async function findOperation(
  runtime: OperationRuntime,
  operation: string,
): Promise<{ entry: CatalogEntry } | { result: CallToolResult }> {
  const denied = await runtime.denied("search");
  if (denied) return { result: errorResult(denied) };
  const read = await readCatalog(runtime);
  if ("error" in read) return { result: errorResult(read.error) };
  const entry = read.catalog.find((item) => item.name === operation);
  return entry
    ? { entry }
    : {
        result: structuredResult({
          error: `Pond has no operation named ${operation}.`,
          reason: "operation_not_found",
          next: "Find the operation's name with list_operations.",
        }),
      };
}

function failure(reply: { error: string; reason?: string }): CallToolResult {
  if (reply.reason === "stale_preview") {
    return structuredResult({
      error: reply.error,
      reason: "effects_changed",
      retryable: false,
      next: "Dry-run the operation again and ask the person to approve the new plan.",
    });
  }
  return reply.reason
    ? structuredResult({ error: reply.error, reason: reply.reason })
    : errorResult(reply.error);
}

const BatchFailures = z.object({
  failed: z.number().int().positive(),
  results: z.array(z.unknown()),
});

function replyResult(
  reply: PondReply,
  outcome: "read" | "applied",
): CallToolResult {
  if ("error" in reply) return failure(reply);
  const result = summarizeOperationResult(reply.data);
  if (outcome === "applied") {
    const batch = BatchFailures.safeParse(reply.data);
    if (batch.success) {
      return batch.data.failed === batch.data.results.length
        ? structuredResult({
            outcome: "failed",
            error: "Every item failed.",
            result,
          })
        : structuredResult({ outcome: "partial", result });
    }
  }
  return structuredResult({ outcome, result });
}

function matches(entry: CatalogEntry, terms: Array<string>): boolean {
  const text = `${entry.name} ${entry.description}`.toLocaleLowerCase();
  return terms.every((term) => text.includes(term));
}

export function registerOperationTools(
  server: McpServer,
  runtimeFor: (library?: string) => Promise<OperationRuntime> = libraryRuntime,
): void {
  server.registerTool(
    "list_operations",
    {
      title: "List Pond Operations",
      description:
        "Find actions to save links, import bookmarks, check Inbox settings and Rules, or organize Saves. Pass `operation` for its input schema. Use run_read_operation for `read` and run_operation for `review`. Changes require Edit Library.",
      inputSchema: listInput,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ library, query, operation, offset = 0, limit = 40 }) => {
      const runtime = await runtimeFor(library);
      const denied = await runtime.denied("search");
      if (denied) return errorResult(denied);
      const read = await readCatalog(runtime);
      if ("error" in read) return errorResult(read.error);
      const editLibrary = !(await runtime.denied("edit"));
      if (operation) {
        const entry = read.catalog.find((item) => item.name === operation);
        return entry
          ? structuredResult({ ...entry, editLibrary })
          : errorResult(`Pond has no operation named ${operation}.`);
      }
      const terms = (query ?? "")
        .toLocaleLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      const found = read.catalog.filter((entry) => matches(entry, terms));
      const page = found.slice(offset, offset + limit);
      return structuredResult({
        editLibrary,
        operations: page.map(({ name, description, access }) => ({
          name,
          description,
          access,
        })),
        total: found.length,
        ...(offset + page.length < found.length && {
          nextOffset: offset + page.length,
        }),
      });
    },
  );
  server.registerTool(
    "run_read_operation",
    {
      title: "Run Pond Read Operation",
      description:
        "Run an operation from list_operations whose access is `read`, and return its result. It never changes the Library. Run edits with run_operation.",
      inputSchema: readInput,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ library, operation, arguments: args = {} }) => {
      const runtime = await runtimeFor(library);
      const found = await findOperation(runtime, operation);
      if ("result" in found) return found.result;
      const request = ApiOperationRequestSchema.parse({
        operation,
        arguments: args,
      });
      if (found.entry.access !== "read") {
        return structuredResult({
          error: `${operation} changes the Library. Run it with run_operation.`,
          reason: "edit_operation",
          next: { tool: "run_operation", arguments: request },
        });
      }
      return replyResult(await runtime.run(request), "read");
    },
  );
  server.registerTool(
    "run_operation",
    {
      title: "Run Pond Operation",
      description:
        "Save links with saves.addLinks or organize existing Saves. Requires Search Saves and Edit Library. For 100 or more links or Saves, confirm the preview with the person before sending effectsDigest and expectedCount. Never split a request to skip this check. Permanent deletion is unavailable.",
      inputSchema: runInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({
      library,
      operation,
      arguments: args = {},
      dryRun,
      effectsDigest,
      expectedCount,
    }) => {
      const runtime = await runtimeFor(library);
      const found = await findOperation(runtime, operation);
      if ("result" in found) return found.result;
      const { entry } = found;
      const request = ApiOperationRequestSchema.parse({
        operation,
        arguments: args,
      });
      if (entry.access === "read") {
        return structuredResult({
          error: `${operation} only reads. Run it with run_read_operation.`,
          reason: "read_operation",
          next: { tool: "run_read_operation", arguments: request },
        });
      }
      const editDenied = await runtime.denied("edit");
      if (editDenied) {
        return structuredResult({
          error: editDenied,
          reason: "edit_library_off",
          userActionRequired: true,
        });
      }
      if (!dryRun && effectsDigest) {
        return replyResult(
          await runtime.run({
            ...request,
            token: effectsDigest,
            expectedCount,
          }),
          "applied",
        );
      }
      const reply = await runtime.preview(request);
      if ("error" in reply) return failure(reply);
      const preview = PreviewSchema.safeParse(reply.data);
      if (!preview.success) {
        return errorResult("Pond answered without a preview token.");
      }
      const { count, largeSelection, token, libraryId, expiresAt } =
        preview.data;
      if (library !== undefined && libraryId !== library) {
        return structuredResult({
          error: "The selected Library changed. Try again.",
          reason: "library_mismatch",
        });
      }
      const mismatch = expectedCount !== undefined && expectedCount !== count;
      if (!dryRun && !largeSelection && !mismatch) {
        return replyResult(
          await runtime.run({ ...request, token, expectedCount }),
          "applied",
        );
      }
      return structuredResult({
        outcome: "planned",
        operation,
        ...(preview.data.unit === "links"
          ? { submittedLinkCount: count }
          : { selectedSaveCount: count }),
        libraryId,
        effectsDigest: token,
        expiresAt: new Date(expiresAt).toISOString(),
        userActionRequired: largeSelection || mismatch,
        ...(mismatch && { reason: "count_mismatch" }),
        next:
          largeSelection || mismatch
            ? "Confirm the count with the person, then send the original arguments, effectsDigest and expectedCount."
            : "Send the same operation and arguments with effectsDigest to apply.",
      });
    },
  );
}
