import type { ListKind } from "@pond/schema/db";

type TwoListKind = Extract<ListKind, "saved" | "liked">;

/** Where a backfill that reads Saved and then Liked stopped. An empty cursor starts the list from the top. */
export interface ListResume {
  kind: TwoListKind;
  cursor: string;
}

/** Marks the place of a fetch for new posts. A walk of the whole list starts from the top instead of there. */
const NEW_POSTS = "new:";

export function formatListResume(
  resume: ListResume | null,
  full: boolean,
): string | null {
  return resume && `${full ? "" : NEW_POSTS}${resume.kind}:${resume.cursor}`;
}

/** Null when nothing is stored, or when the other kind of walk stored it. */
export function parseListResume(
  stored: string | null | undefined,
  full: boolean,
): ListResume | null {
  const match = /^(new:)?(saved|liked):(.*)$/.exec(stored ?? "");
  if (!match || (match[1] === undefined) !== full) return null;
  return {
    kind: match[2] === "liked" ? "liked" : "saved",
    cursor: match[3] ?? "",
  };
}

/**
 * The place worth keeping. A fetch for new posts only needs one past posts it just saved, because the next fetch
 * stops at those; otherwise that fetch gets there from the top.
 */
export function placeToKeep(
  stop: ListResume | null,
  run: { full: boolean; continuing: boolean; fresh: number },
): ListResume | null {
  if (run.full) return stop;
  return stop?.cursor && (run.continuing || run.fresh > 0) ? stop : null;
}

type ListWalk =
  | { ok: true; resumeCursor?: string | undefined }
  | { ok: false; reason: string };

/** Null when the walk finished, or failed in a way that a later run wouldn't continue from. */
export function stoppedAt(
  kind: TwoListKind,
  walk: ListWalk,
  startedAt = "",
): ListResume | null {
  if (!walk.ok) {
    return walk.reason === "rate_limited" ? { kind, cursor: startedAt } : null;
  }
  return walk.resumeCursor ? { kind, cursor: walk.resumeCursor } : null;
}

/** Args for one list, starting where the last run stopped in it. */
export function resumeArgs(
  kind: TwoListKind,
  resume: ListResume | null,
): { resumeCursor?: string } {
  return resume?.kind === kind && resume.cursor
    ? { resumeCursor: resume.cursor }
    : {};
}
