import log from "electron-log/main.js";

export interface ServerBackgroundDeps {
  applySavedProxy: () => Promise<void>;
  openIndex: () => Promise<void>;
  reportStatus: (mayFetch: boolean) => Promise<void>;
  watchLibraryFolder: () => void;
  recordLibrary: () => Promise<void>;
  startQueue: () => void;
  startLibraryBackgroundWork: () => Promise<void>;
  startUpkeep: () => Promise<void>;
  takeQueuedSaves: () => Promise<void>;
  listenForLocalEdits: () => Promise<void>;
  startScheduledFetching: () => Promise<void>;
}

/** What a server does for its Library besides answering the API, with no window to wait for. */
export async function startServerBackgroundWork(
  options: { fetch: boolean },
  deps: ServerBackgroundDeps,
): Promise<void> {
  /** The queue and the schedules fetch as soon as they start, and Chromium starts on the system proxy. */
  await deps
    .applySavedProxy()
    .catch((cause: unknown) =>
      log.warn("[pond server] couldn't apply the saved proxy", cause),
    );
  await deps.openIndex();
  /** Read before the queue starts, so the line counts what was waiting when the server came up. */
  await deps
    .reportStatus(options.fetch)
    .catch((cause: unknown) =>
      log.warn("[pond server] couldn't read the Library's status", cause),
    );
  deps.watchLibraryFolder();
  await deps
    .recordLibrary()
    .catch((cause: unknown) =>
      log.warn("[pond server] recording the Library failed", cause),
    );
  /** Saves created over the API are fetched by the same pipeline the app runs. */
  deps.startQueue();
  await deps.startLibraryBackgroundWork();
  /** Nobody opens this Library in a window, so the server empties its Trash and trims its caches when they come due. */
  await deps.startUpkeep();
  /**
   * The app can't open while a server runs, so the server takes the saves the browser
   * extension left for Pond. Missing them doesn't stop the server.
   */
  await deps
    .takeQueuedSaves()
    .catch((cause: unknown) =>
      log.warn("[pond server] couldn't take queued saves", cause),
    );
  /**
   * Agents and the browser extension on this computer reach the app over its per-user socket.
   * The server answers there too, or an agent's edit is refused and a save waits in a folder.
   * Without the socket both still happen as before, so a failure here doesn't stop the server.
   */
  await deps
    .listenForLocalEdits()
    .catch((cause: unknown) =>
      log.warn("[pond server] couldn't listen for local edits", cause),
    );
  /** A server left running is the computer that fetches for a shared Library, unless it was told not to. */
  if (options.fetch) await deps.startScheduledFetching();
}
