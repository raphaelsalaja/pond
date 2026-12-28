import log from "electron-log/main.js";

export interface ServerBackgroundDeps {
  openIndex: () => Promise<void>;
  watchLibraryFolder: () => void;
  recordLibrary: () => Promise<void>;
  startQueue: () => void;
  startLibraryBackgroundWork: () => Promise<void>;
  startUpkeep: () => Promise<void>;
  startScheduledFetching: () => Promise<void>;
}

/** What a server does for its Library besides answering the API, with no window to wait for. */
export async function startServerBackgroundWork(
  options: { fetch: boolean },
  deps: ServerBackgroundDeps,
): Promise<void> {
  await deps.openIndex();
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
  /** A server left running is the computer that fetches for a shared Library, unless it was told not to. */
  if (options.fetch) await deps.startScheduledFetching();
}
