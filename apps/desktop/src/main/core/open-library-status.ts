import { readLibraryId } from "../lib/library-id";
import { resolvePaths } from "../paths";
import { holderFile, readHolder } from "./library-holder";
import { libraryStatusLine, readLibraryStatus } from "./library-status";
import type { LibraryStatus } from "./library-status";
import { pendingRequests } from "./library-sync/publish-request";
import { readQueueSummary } from "./pipeline/queue-summary";
import { getPrefs } from "./prefs";

/** How the interface names the computer Pond runs on. */
export const THIS_DEVICE =
  process.platform === "darwin" ? "this Mac" : "this computer";

/**
 * The status of the Library this process has open. `mayFetch` is false for a server
 * started with `--no-fetch`, which leaves fetching to another computer whatever the switch says.
 */
export function readOpenLibraryStatus(mayFetch = true): Promise<LibraryStatus> {
  const paths = resolvePaths();
  return readLibraryStatus({
    heldBy: () => readHolder(holderFile(paths))?.host ?? null,
    fetches: async () =>
      mayFetch && (await getPrefs()).system.fetchOnThisDevice,
    requests: async () => (await pendingRequests(paths.libraryRoot)).length,
    unfinished: async () => (await readQueueSummary()).actionable,
  });
}

/**
 * The status of a Library that isn't open in this process, read from its folder and from the
 * holder file beside its index. Its unfinished Saves stay unknown: counting them means opening
 * its index, which a status line shouldn't do.
 */
export function readClosedLibraryStatus(
  root: string,
  indexesDir: string,
  fetches: boolean,
): Promise<LibraryStatus> {
  return readLibraryStatus({
    heldBy: () => {
      const libraryId = readLibraryId(root);
      return libraryId
        ? (readHolder(holderFile({ indexesDir, libraryId }))?.host ?? null)
        : null;
    },
    fetches: () => fetches,
    requests: async () => (await pendingRequests(root)).length,
    unfinished: async () => null,
  });
}

export interface LibraryStatusEntry {
  path: string;
  name: string;
  active: boolean;
  line: string;
}

interface ListedLibrary {
  path: string;
  name: string;
  active: boolean;
  available: boolean;
}

interface LibraryStatusListSources {
  fetches: () => Promise<boolean>;
  open: () => Promise<LibraryStatus>;
  closed: (root: string, fetches: boolean) => Promise<LibraryStatus>;
}

/** One line per Library this computer can reach, the open one first. A Library whose status can't be read is left out. */
export async function listLibraryStatus(
  libraries: ReadonlyArray<ListedLibrary>,
  sources: LibraryStatusListSources,
  device: string = THIS_DEVICE,
): Promise<Array<LibraryStatusEntry>> {
  const fetches = await sources.fetches();
  const entries = await Promise.all(
    libraries.map(async ({ path, name, active, available }) => {
      if (!available) return [];
      const status = await (
        active ? sources.open() : sources.closed(path, fetches)
      ).catch(() => null);
      return status
        ? [{ path, name, active, line: libraryStatusLine(status, device) }]
        : [];
    }),
  );
  return entries.flat().sort((a, b) => Number(b.active) - Number(a.active));
}
