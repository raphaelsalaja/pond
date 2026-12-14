import { ulid } from "ulid";
import type {
  ExcerptCreateInput,
  ExcerptQueryResults,
  ExcerptResult,
  ExcerptView,
} from "../../../shared/excerpt-contracts";
import {
  canonicalize,
  findExactQuote,
  readerText,
} from "../../../shared/excerpt-text";
import { getDb } from "../../db";
import { readNote } from "../note-file";
import { readSave } from "../pipeline/workers/apply";
import { activeExcerptWriter } from "./active-excerpts";
import { captureText } from "./anchor";
import { createTextExcerpt, refreshTextExcerpt } from "./capture";
import {
  getExcerpt,
  getExcerpts,
  listExcerptIssues,
  listExcerpts,
} from "./excerpt-index";
import type { ExcerptListOptions } from "./excerpt-index";
import { viewExcerpts } from "./excerpt-views";
import { newExcerptId } from "./excerpt-writer";
import type { ExcerptBackup, ExcerptWrite } from "./excerpt-writer";

/** Deleted Excerpts kept for Undo, newest last. Only the latest few, since each holds its images. */
const UNDO_LIMIT = 20;
const undoable = new Map<
  string,
  {
    kind: "delete" | "update";
    libraryId: string;
    backups: ReadonlyArray<ExcerptBackup>;
  }
>();

/** Keeps backups for Undo and says which token puts them back. */
function keepForUndo(
  kind: "delete" | "update",
  libraryId: string,
  backups: ReadonlyArray<ExcerptBackup>,
): string {
  const token = ulid();
  undoable.set(token, { kind, libraryId, backups });
  while (undoable.size > UNDO_LIMIT) {
    const oldest = undoable.keys().next().value;
    if (oldest === undefined) break;
    undoable.delete(oldest);
  }
  return token;
}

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
  return {
    ok: true,
    token: keepForUndo("delete", writer.libraryId, [removed.backup]),
  };
}

/** Takes the passage as its source has it now, keeping the old snapshot for Undo. */
export async function updateExcerptFromSource(
  id: string,
): Promise<ExcerptQueryResults["excerpts.updateFromSource"]> {
  const writer = await activeExcerptWriter();
  const updated = await refreshTextExcerpt(id);
  if (!updated.ok) return updated;
  return {
    ok: true,
    excerpt: updated.excerpt,
    token: keepForUndo("update", writer.libraryId, [updated.previous]),
  };
}

/** Undoes a delete or an update, once. */
export async function undoExcerptChange(token: string): Promise<ExcerptResult> {
  const kept = undoable.get(token);
  if (!kept) return { ok: false, error: "That Excerpt can't be put back now." };
  const writer = await activeExcerptWriter();
  let restored: ExcerptWrite = {
    ok: false,
    error: "That Excerpt can't be put back now.",
  };
  for (const backup of kept.backups) {
    restored =
      kept.kind === "delete"
        ? await writer.restore(kept.libraryId, backup)
        : await writer.revert(kept.libraryId, backup);
    if (!restored.ok) return restored;
  }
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

/**
 * After Extract to New Note, the Excerpts of `from` whose passage is now in
 * `to`, so Pond can offer to move them. Only offered, never moved unasked.
 */
export async function extractedExcerpts(
  from: string,
  to: string,
): Promise<Array<string>> {
  const note = await readNote(to);
  if (!note) return [];
  const canonical = canonicalize(readerText(note.markdown));
  const db = await getDb();
  return listExcerpts(db.$raw, { sourceId: from, limit: 1000 }).flatMap(
    (excerpt) =>
      excerpt.kind === "text" &&
      findExactQuote(canonical, excerpt.selector.quote)
        ? [excerpt.id]
        : [],
  );
}

/** Points these Excerpts at `to`, finding each passage there. One Undo puts them all back. */
export async function moveExcerptsToSource(
  ids: ReadonlyArray<string>,
  to: string,
): Promise<ExcerptQueryResults["excerpts.moveToSource"]> {
  const source = await readSave(to);
  const note = source && !source.deletedAt ? await readNote(to) : null;
  if (!source || !note) {
    return { ok: false, error: "That Note is no longer in the Library." };
  }
  const writer = await activeExcerptWriter();
  const backups: Array<ExcerptBackup> = [];
  for (const id of new Set(ids)) {
    const moved = await writer.update(writer.libraryId, id, (excerpt) => {
      if (excerpt.kind !== "text") return { error: "Only Note Excerpts move." };
      const selector = captureText(note.markdown, excerpt.body, null);
      if (!selector) return { error: "Its passage isn't in that Note." };
      return {
        ...excerpt,
        source: to,
        asset: note.path ?? "note.md",
        sourceTitle: source.title?.trim() ?? "",
        sourceSha256: note.revision,
        selector,
      };
    });
    if (moved.ok) backups.push(moved.previous);
  }
  if (backups.length === 0) {
    return { ok: false, error: "None of these Excerpts are in that Note." };
  }
  return {
    ok: true,
    moved: backups.length,
    token: keepForUndo("update", writer.libraryId, backups),
  };
}
