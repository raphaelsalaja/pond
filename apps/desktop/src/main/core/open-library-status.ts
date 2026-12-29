import { resolvePaths } from "../paths";
import { holderFile, readHolder } from "./library-holder";
import { readLibraryStatus } from "./library-status";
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
