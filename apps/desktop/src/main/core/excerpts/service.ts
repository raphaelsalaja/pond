import { ulid } from "ulid";
import type {
  ExcerptCreateInput,
  ExcerptQueryResults,
  ExcerptResult,
  ExcerptView,
} from "../../../shared/excerpt-contracts";
import { getDb } from "../../db";
import { activeExcerptWriter } from "./active-excerpts";
import { createTextExcerpt } from "./capture";
import {
  getExcerpt,
  getExcerpts,
  listExcerptIssues,
  listExcerpts,
} from "./excerpt-index";
import type { ExcerptListOptions } from "./excerpt-index";
import { viewExcerpts } from "./excerpt-views";
import { newExcerptId } from "./excerpt-writer";
import type { ExcerptBackup } from "./excerpt-writer";

/** Deleted Excerpts kept for Undo, newest last. Only the latest few, since each holds its images. */
const UNDO_LIMIT = 20;
const undoable = new Map<
  string,
  { libraryId: string; backup: ExcerptBackup }
>();

export function createExcerpt(
  input: ExcerptCreateInput,
): Promise<ExcerptResult> {
  return createTextExcerpt(input, newExcerptId());
}

export async function excerptView(id: string): Promise<ExcerptView | null> {
  const db = await getDb();
  const excerpt = getExcerpt(db.$raw, id);
  if (!excerpt) return null;
  const [view] = await viewExcerpts([excerpt]);
  return view ?? null;
}

export async function excerptViews(
  ids: ReadonlyArray<string>,
): Promise<Array<ExcerptView>> {
  const db = await getDb();
  return viewExcerpts(getExcerpts(db.$raw, [...new Set(ids)]));
}

export async function listExcerptViews(
  options: ExcerptListOptions,
): Promise<Array<ExcerptView>> {
  const db = await getDb();
  return viewExcerpts(listExcerpts(db.$raw, options));
}

/** Deletes an Excerpt and keeps it a while, so Undo can put it back with its images. */
export async function deleteExcerpt(
  id: string,
): Promise<ExcerptQueryResults["excerpts.delete"]> {
  const writer = await activeExcerptWriter();
  const removed = await writer.remove(writer.libraryId, id);
  if (!removed.ok) return removed;
  if (!removed.backup) return { ok: true, token: null };
  const token = ulid();
  undoable.set(token, { libraryId: writer.libraryId, backup: removed.backup });
  while (undoable.size > UNDO_LIMIT) {
    const oldest = undoable.keys().next().value;
    if (oldest === undefined) break;
    undoable.delete(oldest);
  }
  return { ok: true, token };
}

export async function undoDeleteExcerpt(token: string): Promise<ExcerptResult> {
  const kept = undoable.get(token);
  if (!kept) return { ok: false, error: "That Excerpt can't be put back now." };
  const writer = await activeExcerptWriter();
  const restored = await writer.restore(kept.libraryId, kept.backup);
  if (!restored.ok) return restored;
  undoable.delete(token);
  const [view] = await viewExcerpts([restored.excerpt]);
  return view
    ? { ok: true, excerpt: view }
    : { ok: false, error: "That Excerpt can't be put back now." };
}

export async function excerptIssues(): Promise<
  ExcerptQueryResults["excerpts.issues"]
> {
  const db = await getDb();
  return listExcerptIssues(db.$raw);
}
