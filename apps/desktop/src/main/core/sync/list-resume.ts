import type { ListKind } from "@pond/schema/db";

type TwoListKind = Extract<ListKind, "saved" | "liked">;

/** Where a backfill that reads Saved and then Liked stopped. An empty cursor starts the list from the top. */
export interface ListResume {
  kind: TwoListKind;
  cursor: string;
}

export function formatListResume(resume: ListResume | null): string | null {
  return resume && `${resume.kind}:${resume.cursor}`;
}

export function parseListResume(
  stored: string | null | undefined,
): ListResume | null {
  const match = /^(saved|liked):(.*)$/.exec(stored ?? "");
  if (!match) return null;
  return {
    kind: match[1] === "liked" ? "liked" : "saved",
    cursor: match[2] ?? "",
  };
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
