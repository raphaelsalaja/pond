/**
 * The memory view (#1037): every memory unit in the open Library with the
 * Saves and fish chats that support it, and the corrections the person can
 * make. Each correction is written to the unit's file in `memory/`.
 */

import type { EmptyInput } from "./query-contracts-shared";

export type MemoryViewKind =
  | "context"
  | "directive"
  | "preference"
  | "project_status"
  | "world"
  | "experience"
  | "observation"
  | "entity";

/** What an `entity` unit names. */
export type MemoryViewEntityType = "person" | "project" | "place" | "tool";

export interface MemoryViewUnit {
  id: string;
  /** Relative to `memory/`. */
  path: string;
  kind: MemoryViewKind;
  scope: string;
  title: string;
  body: string;
  actor: string;
  recordedAt: string;
  occurredAt: string | null;
  /** Cited Saves, including ones since deleted. */
  saves: Array<string>;
  chats: Array<string>;
  contradicts: Array<string>;
  /** The `entity` units this unit is about. */
  entities: Array<string>;
  /** For an `entity` unit: what it names, or null when its file doesn't say. */
  entityType: MemoryViewEntityType | null;
  /** For an `entity` unit: its other names. */
  aliases: Array<string>;
  supersedes: string | null;
  confirmedAt: string | null;
  staleAt: string | null;
  forgottenAt: string | null;
  mergedInto: string | null;
}

export interface MemoryViewSave {
  id: string;
  title: string | null;
  url: string | null;
}

export interface MemoryViewChat {
  id: string;
  title: string | null;
  fishId: string;
}

export interface MemoryView {
  units: Array<MemoryViewUnit>;
  /** The live Saves units cite. A cited Save missing here was deleted. */
  saves: Array<MemoryViewSave>;
  chats: Array<MemoryViewChat>;
  /** Files in `memory/` Pond couldn't read, which the view can't show. */
  issues: number;
}

export type MemoryCorrectionInput =
  | { action: "edit"; id: string; body: string }
  | { action: "confirm" | "stale" | "forget" | "restore"; id: string }
  | { action: "merge"; id: string; from: string }
  | {
      action: "unlink";
      id: string;
      link: "save" | "chat" | "contradicts" | "entity";
      target: string;
    };

export type MemoryCorrectionResult =
  | { ok: true }
  | { ok: false; error: string };

export interface MemoryViewQueryInputs {
  "memory.view": EmptyInput;
  "memory.correct": MemoryCorrectionInput;
}

export interface MemoryViewQueryResults {
  "memory.view": MemoryView;
  "memory.correct": MemoryCorrectionResult;
}
