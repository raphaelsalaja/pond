import { serve } from "@hono/node-server";
import type { ServerType } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { API_VERSION } from "@pond/schema/api";
import type { ApiTokenInfo } from "@pond/schema/api";
import { app as electronApp } from "electron";
import log from "electron-log/main.js";
import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { z } from "zod";
import { DEFAULT_INGEST_PORT } from "../../shared/constants";
import { pondMcpSnippet } from "../core/agent/mcp-hosts";
import { getPrefs } from "../core/prefs";
import { outsideLibrary } from "../database/guest";
import { getIngestToken } from "../keychain";
import { labelWork } from "../lib/main-thread-work";
import type { ApiRuntime } from "./api-runtime";
import { apiTokens } from "./api-tokens";
import { createAuthLimiter, createRequireAuth } from "./auth";
import { createEnqueueHandler } from "./enqueue";
import type { EnqueueDependencies } from "./enqueue";
import { apiError, handleApiError } from "./errors";
import { libraryRoutes } from "./library";
import { libraryLocationRoutes } from "./library-locations";
import { isLoopback } from "./loopback";
import { operationRoutes } from "./operations";
import { savesRoutes } from "./saves";
import { sessionImportHandler } from "./session-import";
import { sessionPendingHandler } from "./session-pending";

/** The CLI, Alfred and MCP send no `Origin`; browsers get extensions plus pages named in `prefs.api.allowedOrigins`. */
export function isAllowedOrigin(
  origin: string | undefined,
  extraAllowed: ReadonlyArray<string>,
): boolean {
  if (!origin || origin === "null") return false;
  if (origin.startsWith("chrome-extension://")) return true;
  if (origin.startsWith("moz-extension://")) return true;
  if (origin.startsWith("safari-web-extension://")) return true;
  for (const allowed of extraAllowed) {
    if (!allowed) continue;
    if (origin === allowed) return true;
    if (allowed.endsWith("*") && origin.startsWith(allowed.slice(0, -1))) {
      return true;
    }
  }
  return false;
}

/** Answers CORS for browser extensions and the pages named in `prefs.api.allowedOrigins`. */
const desktopCors: MiddlewareHandler = async (c, next) => {
  const origin = c.req.header("origin");
  const prefs = await getPrefs();
  if (origin && isAllowedOrigin(origin, prefs.api.allowedOrigins)) {
    c.res.headers.set("Access-Control-Allow-Origin", origin);
    c.res.headers.set("Vary", "Origin");
    c.res.headers.set(
      "Access-Control-Allow-Headers",
      "authorization, content-type",
    );
    c.res.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  }
  if (c.req.method === "OPTIONS") {
    return c.body(null, 204);
  }
  await next();
};

export interface ApiAppOptions {
  version: string;
  /** Runs before every route, so it also answers preflight requests. */
  guard: MiddlewareHandler;
  /** The token that reaches every route. */
  token: () => Promise<string | null>;
  scopedToken: (presented: string) => Promise<ApiTokenInfo | null>;
  unauthorizedMessage?: string;
  limiter?: ReturnType<typeof createAuthLimiter>;
  /** Off for the headless server, which stays on the Library it was started with. */
  libraryLocations: boolean;
  /** The desktop app tells loopback callers how to start its MCP server. */
  mcpSnippet: boolean;
  runtime?: ApiRuntime;
  enqueue?: EnqueueDependencies;
}

export function buildApiApp(options: ApiAppOptions): Hono {
  const api = new Hono();

  api.use("*", options.guard);

  api.get("/api/v2/app/info", async (c) => {
    const { command, args } = pondMcpSnippet();
    return c.json({
      status: "success",
      data: {
        name: "pond",
        version: options.version,
        platform: process.platform,
        arch: process.arch,
        apiVersion: API_VERSION,
        ...(options.mcpSnippet &&
          isLoopback(getConnInfo(c).remote.address) && {
            mcp: { command, args },
          }),
      },
    });
  });

  const requireAuth = createRequireAuth({
    localToken: options.token,
    scopedToken: options.scopedToken,
    limiter: options.limiter ?? createAuthLimiter(),
    remoteAddress: (c) => getConnInfo(c).remote.address,
    unauthorizedMessage: options.unauthorizedMessage,
  });

  api.use("/api/v2/enqueue", requireAuth);
  api.use("/api/v2/saves/*", requireAuth);
  api.use("/api/v2/library/*", requireAuth);
  api.use("/api/v2/operations/*", requireAuth);
  api.use("/api/v2/session/*", requireAuth);

  api.post("/api/v2/enqueue", createEnqueueHandler(options.enqueue));
  api.route("/api/v2/saves", savesRoutes(options.runtime));
  api.route("/api/v2/library", libraryRoutes(options.runtime));
  if (options.libraryLocations) {
    api.route("/api/v2/library", libraryLocationRoutes());
  }
  api.route("/api/v2/operations", operationRoutes(options.runtime));
  api.post("/api/v2/session/import", sessionImportHandler);
  api.get("/api/v2/session/pending", sessionPendingHandler);

  api.notFound((c) =>
    apiError(c, "not_found", `No route for ${c.req.method} ${c.req.path}.`),
  );
  api.onError(handleApiError);

  return api;
}

const authLimiter = createAuthLimiter();

function buildApp(): Hono {
  return buildApiApp({
    version: electronApp.getVersion(),
    guard: desktopCors,
    token: getIngestToken,
    scopedToken: apiTokens.authenticate,
    limiter: authLimiter,
    libraryLocations: true,
    mcpSnippet: true,
  });
}

export interface RunningServer {
  server: ServerType;
  port: number;
  host: string;
  close: () => Promise<void>;
}

const BoundAddressSchema = z.object({ port: z.number() });

/** Serves `hono` on `host`, resolving once the port is bound. */
export async function listenApi(
  hono: Hono,
  host: string,
  port: number,
): Promise<RunningServer> {
  const nodeServer = await new Promise<ServerType>((resolve, reject) => {
    const server = serve(
      {
        /** A request starts in no Library, wherever the server was started from: its route enters the one it is for. */
        fetch: (request, env) =>
          outsideLibrary(() =>
            labelWork("http", () => hono.fetch(request, env)),
          ),
        hostname: host,
        port,
      },
      () => resolve(server),
    );
    server.once("error", reject);
  });

  /** Port 0 asks the system for a free port, so report the one it gave. */
  const bound = BoundAddressSchema.safeParse(nodeServer.address());
  return {
    server: nodeServer,
    port: bound.success ? bound.data.port : port,
    host,
    close: () =>
      new Promise<void>((resolve, reject) => {
        nodeServer.close((err) => (err ? reject(err) : resolve()));
        /** `close()` waits for open connections, so a held request would block quitting. */
        if ("closeAllConnections" in nodeServer) {
          nodeServer.closeAllConnections();
        }
      }),
  };
}

export async function startHttpServer(
  preferredPort = DEFAULT_INGEST_PORT,
  bind: "loopback" | "lan" = "loopback",
): Promise<RunningServer> {
  const host = bind === "lan" ? "0.0.0.0" : "127.0.0.1";
  const running = await listenApi(buildApp(), host, preferredPort);
  log.info(`[pond http] listening on http://${host}:${preferredPort}/api/v2/`);
  return running;
}
