import { join } from "node:path";
import { app, session } from "electron";
import log from "electron-log/main.js";
import { syncLibraryRootMetadata } from "./core/library-ops";
import { libraryStatusLine } from "./core/library-status";
import { readOpenLibraryStatus, THIS_DEVICE } from "./core/open-library-status";
import { startReconciler } from "./core/pipeline/reconciler-client";
import { getPrefs } from "./core/prefs";
import { commitLibraryPointer } from "./core/recent-libraries";
import { getDb } from "./db";
import { createRemoteGuard } from "./http/remote-guard";
import { buildApiApp, listenApi } from "./http/server";
import type { RunningServer } from "./http/server";
import { checkPointerSafety } from "./lib/library-pointer";
import {
  startLibraryBackgroundWork,
  watchLibraryFolder,
} from "./library-services";
import { startUpkeep } from "./library-upkeep";
import { libraryRoot } from "./paths";
import { applySavedProxyToSessions } from "./proxy";
import { startScheduledFetching } from "./scheduled-fetching";
import { startServerBackgroundWork } from "./server-background-work";
import type { ServerBackgroundDeps } from "./server-background-work";
import { listenForLocalEdits } from "./server-local-socket";
import {
  fetchingLine,
  isLoopbackHost,
  resolveServerToken,
  SERVER_TOKEN_ENV,
  SERVER_TOKEN_FILE,
  ServerStartError,
} from "./server-mode";
import type { ServerOptions } from "./server-mode";
import { registerServerOperations } from "./server-operations";

/** Prints why the server can't start and exits, since nobody sees a window or log. */
function exitWithError(error: Error): void {
  log.error("[pond server] failed to start", error);
  const message =
    error instanceof ServerStartError
      ? error.message
      : `Pond server failed to start: ${error.message}`;
  process.stderr.write(`[pond server] ${message}\n`);
  app.exit(1);
}

/**
 * Points Pond at the Library named by `--library`, the way File > Open Library does, creating the folder if needed.
 * Returns false, after exiting, when the folder can't hold a Library.
 */
export function openServerLibrary(path: string): boolean {
  const safety = checkPointerSafety(path);
  if (!safety.ok) {
    exitWithError(
      new ServerStartError(
        `Pond can't use ${path} as a Library (${safety.reason ?? "unknown_error"}).`,
      ),
    );
    return false;
  }
  commitLibraryPointer(path);
  return true;
}

/**
 * Takes the saves the browser extension left while no Pond was listening, and goes on
 * with a capture the last run left unfinished, as the app does at launch. The folder is
 * watched for as long as the server runs.
 */
export async function takeQueuedSaves(): Promise<void> {
  const [{ captures }, { watchQueuedSaves }, { queuedSavesPath }] =
    await Promise.all([
      import("./core/captures"),
      import("./native/queued-saves"),
      import("./native/paths"),
    ]);
  await captures
    .recover()
    .catch((cause: unknown) =>
      log.warn("[pond server] capture recovery failed", cause),
    );
  await watchQueuedSaves(queuedSavesPath(), async (draft) => {
    await captures.accept(draft);
  });
}

/** What the server starts beside its API, exported so a test can see that nothing is left out. */
export const serverBackgroundDeps: ServerBackgroundDeps = {
  applySavedProxy: () =>
    applySavedProxyToSessions(getPrefs, session.defaultSession),
  openIndex: async () => {
    await getDb();
  },
  reportStatus: async (mayFetch) => {
    const status = await readOpenLibraryStatus(mayFetch);
    process.stdout.write(
      `Library: ${libraryStatusLine(status, THIS_DEVICE)}\n`,
    );
  },
  watchLibraryFolder,
  recordLibrary: async () => {
    await syncLibraryRootMetadata();
  },
  startQueue: startReconciler,
  startLibraryBackgroundWork,
  startUpkeep,
  takeQueuedSaves,
  listenForLocalEdits,
  startScheduledFetching,
};

/** Serves the open Library's API with no window, or exits when it can't. */
export async function startServerMode(
  options: ServerOptions,
): Promise<RunningServer | null> {
  try {
    return await serve(options);
  } catch (error) {
    exitWithError(error instanceof Error ? error : new Error(String(error)));
    return null;
  }
}

async function serve(options: ServerOptions): Promise<RunningServer> {
  const tokenFile = join(app.getPath("userData"), SERVER_TOKEN_FILE);
  const resolved = await resolveServerToken(process.env, tokenFile);
  if ("error" in resolved) throw new ServerStartError(resolved.error);
  const { token } = resolved;

  registerServerOperations();
  const hono = buildApiApp({
    version: app.getVersion(),
    guard: createRemoteGuard(options),
    token: async () => token,
    scopedToken: async () => null,
    unauthorizedMessage: `The token is missing or wrong. Send the server token as a Bearer token; it is in ${SERVER_TOKEN_ENV} or ${tokenFile}.`,
    libraryLocations: false,
    mcpSnippet: false,
  });
  const running = await listenApi(hono, options.host, options.port).catch(
    (cause: unknown) => {
      throw new ServerStartError(
        `Pond couldn't listen on ${options.host}:${options.port} (${String(cause)}).`,
      );
    },
  );

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => app.quit());
  }
  void startServerBackgroundWork(options, serverBackgroundDeps).catch(
    (cause: unknown) =>
      log.error("[pond server] background work failed to start", cause),
  );
  /** The line about fetching is only a courtesy, so unreadable settings don't stop the server. */
  const prefs = await getPrefs().catch(() => null);

  const address = options.host.includes(":")
    ? `[${options.host}]`
    : options.host;
  const lines = [
    `Pond server is serving ${libraryRoot()}`,
    `API: http://${address}:${options.port}/api/v2/`,
    resolved.source === "env"
      ? `Token: from ${SERVER_TOKEN_ENV}`
      : `Token: ${resolved.source === "created" ? "created in" : "read from"} ${tokenFile}`,
  ];
  if (prefs) {
    lines.push(
      fetchingLine({
        fetch: options.fetch,
        fetchOnThisDevice: prefs.system.fetchOnThisDevice,
      }),
    );
  }
  if (!isLoopbackHost(options.host)) {
    lines.push(
      "This server speaks plain HTTP. Reach it over a private network or put an HTTPS proxy in front of it.",
    );
  }
  process.stdout.write(`${lines.join("\n")}\n`);
  log.info("[pond server] listening", {
    host: options.host,
    port: options.port,
  });
  return running;
}
