import type {
  Source,
  SourceSyncPrefs,
  SyncContinuation,
} from "@pond/schema/db";
import { sourcePausedUntil } from "../pipeline/rate-governor";
import { continuedWalkRoomAt } from "../pipeline/source-admission";

interface WalkPart {
  /** Where the list goes on, or null when the walk reached its end. */
  cursor: string | null;
  full: boolean;
  /** Pond continued this part on its own. */
  continuing: boolean;
  created: number;
  /** Source ID of the first post read. */
  first: string | null;
  /** Posts read that were already saved, and how many of the Source's posts Pond knows. */
  reread: number;
  known: number;
  /** The Source turned the list down partway, so asking again on its own can't help. */
  turnedAway?: boolean;
}

/** When the Source can take more of a list, after its budget, cooldown, breaker, and at-risk mark. */
export async function continuesAt(source: Source): Promise<number> {
  const until = sourcePausedUntil(source);
  /** A pause has no end to wait for, so `continueListWalks` checks for one when the time comes. */
  const cooledAt = until === Number.MAX_SAFE_INTEGER ? 0 : until;
  return Math.max(cooledAt, await continuedWalkRoomAt(source));
}

/** Null when there's nothing left to read, or when reading on wouldn't get any further. */
export async function planContinuation(
  source: Source,
  before: Pick<SourceSyncPrefs, "resumeCursor" | "continuation">,
  part: WalkPart,
): Promise<SyncContinuation | null> {
  if (!part.cursor || part.turnedAway) return null;
  const stuck =
    part.cursor === before.resumeCursor ||
    part.first === before.continuation?.first;
  if (part.continuing && part.created === 0 && stuck) return null;
  const reread = (before.continuation?.reread ?? 0) + part.reread;
  /** Twice, because one post can be both saved and liked. */
  if (reread > 2 * part.known) return null;
  return {
    at: new Date(await continuesAt(source)).toISOString(),
    full: part.full || before.continuation?.full === true,
    first: part.first,
    reread,
  };
}

/** Minutes until each new try when the connection dropped. After the last one, the rest waits for the next fetch. */
const RETRY_MINUTES = [5, 15, 45, 120];

/** The same place in the list, a little later. Null when the tries are used up. */
export async function retryContinuation(
  source: Source,
  continuation: SyncContinuation,
): Promise<SyncContinuation | null> {
  const tries = continuation.tries ?? 0;
  const minutes = RETRY_MINUTES[tries];
  if (minutes === undefined) return null;
  const at = Math.max(Date.now() + minutes * 60_000, await continuesAt(source));
  return { ...continuation, at: new Date(at).toISOString(), tries: tries + 1 };
}

export function remainNote(
  continuation: SyncContinuation | null | undefined,
  full = true,
): string {
  if (!continuation) {
    return full
      ? "More remain for the next sync."
      : "Some new posts may be missing. Use Fetch Older Saves to get them.";
  }
  const time = new Date(continuation.at).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `The rest continues on its own around ${time}.`;
}
