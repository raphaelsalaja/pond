import { ApiSearchRequestSchema } from "@pond/schema/api";
import { Hono } from "hono";
import type { Context } from "hono";
import {
  ConversionApiRequestSchema,
  ConversionPresetSchema,
  ImageCompressionRequestSchema,
  VideoCompressionRequestSchema,
} from "../../shared/conversion-contracts";
import { LibraryQueryRequestSchema } from "../../shared/library-query";
import { queryActiveLibraryPage } from "../core/active-library-query";
import { conversionCapabilities } from "../core/conversion-capabilities";
import {
  conversionJobs,
  conversionPresets,
  saveConversionPreset,
} from "../core/conversion-jobs";
import { PondError } from "../lib/pond-error";
import { libraryInfo } from "../ops";
import {
  libraryFolders,
  librarySources,
  libraryTags,
  libraryViews,
  searchSaves,
} from "./api-library";
import { apiRuntime, inLibrary, openLibraryOnly } from "./api-runtime";
import type { ApiRuntime } from "./api-runtime";
import { apiSavesByIds } from "./api-saves";
import { handleApiError, invalidRequest } from "./errors";

/** The routes here that can answer for a Library that isn't open. */
const VISITED = /\/(query|info|tags|folders|views|sources)$/;

/**
 * The Library a request names: `libraryId` in the query string, or in a POST's JSON body.
 * Left out, the open one. Naming two different Libraries is refused.
 */
function named(c: Context, inBody?: string): string | undefined {
  const inQuery = c.req.query("libraryId") || undefined;
  if (inQuery && inBody && inQuery !== inBody) {
    throw new PondError(
      "invalid_request",
      "The request names one Library in its address and another in its body.",
    );
  }
  return inQuery ?? inBody;
}

export function libraryRoutes(runtime: ApiRuntime = apiRuntime) {
  const routes = new Hono();
  /** Conversion and search work on the open Library: a request that names another is refused, not answered for the open one. */
  routes.use("*", async (c, next) => {
    if (!VISITED.test(c.req.path))
      openLibraryOnly(runtime, c.req.query("libraryId") || undefined);
    await next();
  });
  routes.get("/conversion/capabilities", async (c) =>
    c.json({ status: "success", data: await conversionCapabilities() }),
  );
  routes.get("/conversion/presets", (c) =>
    c.json({ status: "success", data: conversionPresets() }),
  );
  routes.post("/conversion/presets", async (c) => {
    const parsed = ConversionPresetSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    return c.json({
      status: "success",
      data: saveConversionPreset(parsed.data),
    });
  });
  routes.post("/conversion/start", async (c) => {
    const parsed = ConversionApiRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    return c.json({
      status: "success",
      data: conversionJobs.start(parsed.data),
    });
  });
  routes.post("/conversion/compress", async (c) => {
    const parsed = ImageCompressionRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    return c.json({
      status: "success",
      data: conversionJobs.startCompression(parsed.data),
    });
  });
  routes.post("/conversion/compress-videos", async (c) => {
    const parsed = VideoCompressionRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    return c.json({
      status: "success",
      data: conversionJobs.startVideoCompression(parsed.data),
    });
  });
  routes.get("/conversion/:id", (c) =>
    c.json({
      status: "success",
      data: conversionJobs.status(c.req.param("id")),
    }),
  );
  routes.post("/conversion/:id/cancel", (c) =>
    c.json({
      status: "success",
      data: conversionJobs.cancel(c.req.param("id")),
    }),
  );
  routes.post("/query", async (c) => {
    const parsed = LibraryQueryRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    const libraryId = named(c, parsed.data.libraryId);
    const data = await inLibrary(runtime, libraryId, "read", async () => {
      const page = await queryActiveLibraryPage(parsed.data);
      return parsed.data.include?.includes("saves")
        ? {
            ...page,
            saves: await apiSavesByIds(runtime, page.ids, {
              includeDeleted: true,
            }),
          }
        : page;
    });
    return c.json({ status: "success", data });
  });
  routes.get("/info", async (c) =>
    c.json({
      status: "success",
      data: await inLibrary(runtime, named(c), "read", () => libraryInfo()),
    }),
  );
  routes.get("/tags", async (c) =>
    c.json({
      status: "success",
      data: await inLibrary(runtime, named(c), "read", () =>
        libraryTags(runtime),
      ),
    }),
  );
  routes.get("/folders", async (c) =>
    c.json({
      status: "success",
      data: await inLibrary(runtime, named(c), "read", () =>
        libraryFolders(runtime),
      ),
    }),
  );
  routes.get("/views", async (c) =>
    c.json({
      status: "success",
      data: await inLibrary(runtime, named(c), "read", () => libraryViews()),
    }),
  );
  routes.get("/sources", async (c) =>
    c.json({
      status: "success",
      data: await inLibrary(runtime, named(c), "read", () =>
        librarySources(runtime),
      ),
    }),
  );
  routes.post("/search", async (c) => {
    const parsed = ApiSearchRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    /** Search reads the open Library's vectors. */
    openLibraryOnly(runtime, named(c, parsed.data.libraryId));
    return c.json({
      status: "success",
      data: await inLibrary(
        runtime,
        named(c, parsed.data.libraryId),
        "read",
        () => searchSaves(runtime, parsed.data),
      ),
    });
  });
  routes.onError(handleApiError);
  return routes;
}
