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
import type { ApiRuntime, LibraryUse } from "./api-runtime";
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

type OperationRuntime = Pick<
  ApiRuntime,
  "libraryId" | "visit" | "visitable" | "checkVisit"
>;

function use(operation: string): LibraryUse {
  return operationAccess(operation) === "read" ? "read" : "edit";
}

export function operationRoutes(runtime: OperationRuntime = apiRuntime): Hono {
  const routes = new Hono();

  routes.get("/", (c) => c.json({ status: "success", data: listOperations() }));

  routes.post("/preview", async (c) => {
    const request = ApiOperationRequestSchema.parse(await c.req.json());
    const libraryId = visited(runtime, request);
    /** Before the token: a preview that passes is what the person confirms. */
    if (libraryId) {
      await runtime.checkVisit?.(libraryId, use(request.operation));
    }
    return c.json({
      status: "success",
      data: previewOperation(request, "api", libraryId),
    });
  });

  routes.post("/run", async (c) => {
    const request = ApiOperationRunSchema.parse(await c.req.json());
    return c.json({
      status: "success",
      data: await inLibrary(
        runtime,
        visited(runtime, request),
        use(request.operation),
        () => runOperation(request),
      ),
    });
  });

  routes.onError(handleApiError);

  return routes;
}
