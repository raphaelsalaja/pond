import {
  ApiOperationRequestSchema,
  ApiOperationRunSchema,
} from "@pond/schema/api";
import { Hono } from "hono";
import {
  listOperations,
  previewOperation,
  runOperation,
} from "../core/agent/operation-gateway";
import { handleApiError } from "./errors";

export function operationRoutes(): Hono {
  const routes = new Hono();

  routes.get("/", (c) => c.json({ status: "success", data: listOperations() }));

  routes.post("/preview", async (c) =>
    c.json({
      status: "success",
      data: previewOperation(
        ApiOperationRequestSchema.parse(await c.req.json()),
      ),
    }),
  );

  routes.post("/run", async (c) =>
    c.json({
      status: "success",
      data: await runOperation(ApiOperationRunSchema.parse(await c.req.json())),
    }),
  );

  routes.onError(handleApiError);

  return routes;
}
