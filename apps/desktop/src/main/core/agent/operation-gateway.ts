import { randomUUID } from "node:crypto";
import type { ApiOperationRequest, ApiOperationRun } from "@pond/schema/api";
import type { JsonValue } from "@pond/schema/json";
import { z } from "zod";
import { PondError } from "../../lib/pond-error";
import { applyPondOperation, pondOperationCatalog } from "./operations";

interface Preview {
  scope: string;
  operation: string;
  arguments: string;
  libraryId: string;
  expiresAt: number;
}

export interface OperationPreview {
  token: string;
  operation: string;
  libraryId: string;
  expiresAt: number;
}

const previews = new Map<string, Preview>();
const PREVIEW_TTL_MS = 5 * 60_000;

function selectOperation(name: string, catalog = pondOperationCatalog()) {
  const selected = catalog.operations.find((entry) => entry.name === name);
  if (!selected) {
    throw new PondError(
      "operation_not_found",
      `No operation is named ${name}.`,
    );
  }
  return selected;
}

function prunePreviews(now = Date.now()): void {
  for (const [token, preview] of previews) {
    if (preview.expiresAt <= now) previews.delete(token);
  }
}

/** Whether an operation only reads, so a visit needs no hold on the Library. */
export function operationAccess(name: string): "read" | "review" {
  return selectOperation(name).access;
}

export function listOperations(
  operations = pondOperationCatalog().operations,
): Array<{
  name: string;
  description: string;
  access: "read" | "review";
  inputSchema: JsonValue;
}> {
  return operations.map((entry) => ({
    name: entry.name,
    description: entry.description,
    access: entry.access,
    inputSchema: z.json().parse(
      z.toJSONSchema(entry.inputSchema, {
        io: "input",
        unrepresentable: "any",
      }),
    ),
  }));
}

function checkArguments(
  schema: z.ZodType,
  args: ApiOperationRequest["arguments"],
) {
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    throw new PondError("invalid_request", z.prettifyError(parsed.error));
  }
}

/**
 * Validates the request and returns a short-lived token bound to the operation, its
 * arguments and the Library it will run in: the open one unless `libraryId` names another.
 */
export function previewOperation(
  request: ApiOperationRequest,
  scope = "api",
  libraryId?: string,
  /** The operations this caller may run, when they aren't the ones registered for the process. */
  catalog = pondOperationCatalog(),
): OperationPreview {
  libraryId ??= catalog.libraryId();
  const selected = selectOperation(request.operation, catalog);
  checkArguments(selected.inputSchema, request.arguments);
  const token = randomUUID();
  const expiresAt = Date.now() + PREVIEW_TTL_MS;
  prunePreviews();
  previews.set(token, {
    scope,
    operation: selected.name,
    arguments: JSON.stringify(request.arguments),
    libraryId,
    expiresAt,
  });
  return { token, operation: selected.name, libraryId, expiresAt };
}

function consumePreview(
  request: ApiOperationRun,
  scope: string,
  libraryId: string,
) {
  const preview = request.token ? previews.get(request.token) : undefined;
  if (request.token) previews.delete(request.token);
  if (
    !preview ||
    preview.scope !== scope ||
    preview.expiresAt <= Date.now() ||
    preview.operation !== request.operation ||
    preview.libraryId !== libraryId ||
    preview.arguments !== JSON.stringify(request.arguments)
  ) {
    throw new PondError(
      "stale_preview",
      "The preview expired or changed. Preview the operation again.",
    );
  }
  return preview;
}

export async function runOperation(
  request: ApiOperationRun,
  scope = "api",
  checkAccess?: () => Promise<void>,
  catalog = pondOperationCatalog(),
): Promise<JsonValue> {
  const selected = selectOperation(request.operation, catalog);
  checkArguments(selected.inputSchema, request.arguments);
  /** Inside a visit this is the visited Library, which is what the preview was bound to. */
  const libraryId = catalog.libraryId();
  if (selected.access === "review") consumePreview(request, scope, libraryId);
  return applyPondOperation(
    { operation: selected.name, arguments: request.arguments, libraryId },
    catalog,
    checkAccess,
  );
}
