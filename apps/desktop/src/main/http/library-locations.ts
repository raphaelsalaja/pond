import { ApiSwitchLibraryRequestSchema } from "@pond/schema/api";
import { Hono } from "hono";
import type { QueryResult } from "../../shared/query-contracts";
import { knownLibraries } from "../core/known-libraries";
import { libraryLocationQueries } from "../ipc/queries/library-locations";
import { resolvePaths } from "../paths";
import { apiError, handleApiError } from "./errors";

interface LibraryLocationRouteDeps {
  recent: () => Promise<
    Array<QueryResult<"library.recent">[number] & { id?: string | null }>
  >;
  switchTo: (path: string) => Promise<QueryResult<"library.switchTo">>;
}

const defaultDeps: LibraryLocationRouteDeps = {
  /** Each Library with the id a request names it by. */
  async recent() {
    const [recent, known] = await Promise.all([
      libraryLocationQueries["library.recent"](),
      knownLibraries(resolvePaths()),
    ]);
    const ids = new Map(known.map((library) => [library.path, library.id]));
    return recent.map((library) => ({
      id: ids.get(library.path) ?? null,
      ...library,
    }));
  },
  switchTo: (path) => libraryLocationQueries["library.switchTo"]({ path }),
};

export function libraryLocationRoutes(
  deps: LibraryLocationRouteDeps = defaultDeps,
): Hono {
  const routes = new Hono();

  routes.get("/recent", async (c) =>
    c.json({ status: "success", data: await deps.recent() }),
  );

  routes.post("/switch", async (c) => {
    const parsed = ApiSwitchLibraryRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return apiError(c, "invalid_request", "Choose a recent Library.");
    }
    const result = await deps.switchTo(parsed.data.path);
    if (!result.ok) {
      return apiError(
        c,
        "library_unavailable",
        result.error ?? "Could not switch Libraries.",
      );
    }
    return c.json({ status: "success", data: result });
  });

  routes.onError(handleApiError);

  return routes;
}
