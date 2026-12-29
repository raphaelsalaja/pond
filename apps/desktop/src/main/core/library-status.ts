/**
 * What a person needs to know about a Library on this computer in one line: who has it open,
 * whether this computer fetches for it, and whether work is waiting. Every part is read from
 * what Pond already records. The fetching switch is kept per computer and never syncs, so the
 * line can say what this computer does and not which other computer fetches.
 */
import type { LibraryHost } from "./library-holder";

export interface LibraryStatus {
  /** What has the Library open for editing on this computer, or null when nothing does. */
  heldBy: LibraryHost | null;
  /** Whether this computer fetches Sources and Watches for the Library by itself. */
  fetches: boolean;
  /** Links and files left in the Library's `requests` folder for a computer to make Saves from. Null when the folder can't be read. */
  requests: number | null;
  /** Saves this computer began and hasn't finished fetching. Null when the Library has no index here. */
  unfinished: number | null;
}

interface LibraryStatusSources {
  heldBy: () => LibraryHost | null;
  fetches: () => boolean | Promise<boolean>;
  requests: () => Promise<number>;
  unfinished: () => Promise<number | null>;
}

/** A part that can't be read is left unknown, so the rest of the line still shows. */
export async function readLibraryStatus(
  sources: LibraryStatusSources,
): Promise<LibraryStatus> {
  const [fetches, requests, unfinished] = await Promise.all([
    sources.fetches(),
    sources.requests().catch(() => null),
    sources.unfinished().catch(() => null),
  ]);
  return { heldBy: sources.heldBy(), fetches, requests, unfinished };
}

const HELD_BY = {
  app: "Open in Pond",
  server: "Open in Pond server",
  agent: "An agent is editing it",
} satisfies Record<LibraryHost, string>;

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function waitingPart({ requests, unfinished }: LibraryStatus): string {
  if (requests === null && unfinished === null) return "Waiting work unknown";
  const waiting = (requests ?? 0) + (unfinished ?? 0);
  if (waiting === 0) return "Nothing waiting";
  return waiting === 1 ? "1 Save waiting" : `${waiting} Saves waiting`;
}

/** `device` is how this computer is named in the interface: "this Mac" or "this computer". */
export function libraryStatusLine(
  status: LibraryStatus,
  device: string,
): string {
  return [
    status.heldBy ? HELD_BY[status.heldBy] : `Not open on ${device}`,
    capitalized(
      status.fetches ? `${device} fetches` : `${device} doesn't fetch`,
    ),
    waitingPart(status),
  ].join(" · ");
}
