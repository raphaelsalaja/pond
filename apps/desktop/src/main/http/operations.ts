import {
  ApiOperationRequestSchema,
  ApiOperationRunSchema,
} from "@pond/schema/api";
import type { ApiOperationRequest } from "@pond/schema/api";
import { Hono } from "hono";
import {
  listOperations,
  operationAccess,
  previewOperation,
  runOperation,
} from "../core/agent/operation-gateway";
import { PondError } from "../lib/pond-error";
import { apiRuntime, inLibrary } from "./api-runtime";
import type { ApiRuntime } from "./api-runtime";
import { handleApiError } from "./errors";

/** The Library a request runs in, when it isn't the open one. */
function visited(
  runtime: OperationRuntime,
  { libraryId, operation }: ApiOperationRequest,
): string | undefined {
  if (!libraryId || libraryId === runtime.libraryId()) return undefined;
  if (!runtime.visit || !runtime.visitable?.(operation)) {
    throw new PondError(
      "library_mismatch",
      "This operation runs in the open Library only. Select that Library in Pond, then run it again.",
    );
  }
  return libraryId;
}

type OperationRuntime = Pick<ApiRuntime, "libraryId" | "visit" | "visitable">;

export function operationRoutes(runtime: OperationRuntime = apiRuntime): Hono {
  const routes = new Hono();

  routes.get("/", (c) => c.json({ status: "success", data: listOperations() }));

  routes.post("/preview", async (c) => {
    const request = ApiOperationRequestSchema.parse(await c.req.json());
    return c.json({
      status: "success",
      data: previewOperation(request, "api", visited(runtime, request)),
    });
  });

  routes.post("/run", async (c) => {
    const request = ApiOperationRunSchema.parse(await c.req.json());
    return c.json({
      status: "success",
      data: await inLibrary(
        runtime,
        visited(runtime, request),
        operationAccess(request.operation) === "read" ? "read" : "edit",
        () => runOperation(request),
      ),
    });
  });

  routes.onError(handleApiError);

  return routes;
}
