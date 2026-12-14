import { saves } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import { inArray } from "drizzle-orm";
import type { Excerpt, ExcerptView } from "../../../shared/excerpt-contracts";
import { isLockedNote } from "../../../shared/locked-note";
import { getDb } from "../../db";
import { readNote } from "../note-file";
import { anchorExcerpt } from "./anchor";
import type { ExcerptSource } from "./anchor";
import { sourceFilePath } from "./source-file";

type SourceRow = Pick<Save, "id" | "title" | "deletedAt" | "files">;

/** Reads the text an Excerpt's kind quotes from. Regions and spans need only the file's hash. */
export interface SourceReaders {
  note(
    id: string,
  ): Promise<{ markdown: string; revision: string | null } | null>;
  /** The text of one PDF page, 1-based, for `pdf-text` Excerpts. */
  pdfPage?(id: string, asset: string, page: number): Promise<string | null>;
}

const defaultReaders: SourceReaders = {
  note: readNote,
  async pdfPage(id, asset, page) {
    const path = sourceFilePath(id, asset);
    if (!path) return null;
    const { readPdfPageText } = await import("../document-text/pdf-text");
    return readPdfPageText(path, page);
  },
};

async function sourceRows(
  ids: ReadonlyArray<string>,
): Promise<Map<string, SourceRow>> {
  if (ids.length === 0) return new Map();
  const db = await getDb();
  const rows = await db
    .select({
      id: saves.id,
      title: saves.title,
      deletedAt: saves.deletedAt,
      files: saves.files,
    })
    .from(saves)
    .where(inArray(saves.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row]));
}

function fileSha(row: SourceRow, asset: string): string | null {
  return row.files.find((file) => file.path === asset)?.sha256 ?? null;
}

async function sourceFor(
  excerpt: Excerpt,
  row: SourceRow | undefined,
  readers: SourceReaders,
  notes: Map<
    string,
    Promise<{ markdown: string; revision: string | null } | null>
  >,
): Promise<ExcerptSource> {
  if (!row) {
    return {
      exists: false,
      trashed: false,
      locked: false,
      text: null,
      sha256: null,
    };
  }
  const base = {
    exists: true,
    trashed: row.deletedAt !== null,
    locked: isLockedNote(row),
  };
  /** A locked Note is never opened to find a passage, even while the Library is unlocked. */
  if (base.trashed || base.locked) return { ...base, text: null, sha256: null };
  switch (excerpt.kind) {
    case "text": {
      let read = notes.get(row.id);
      if (!read) {
        read = readers.note(row.id).catch(() => null);
        notes.set(row.id, read);
      }
      const note = await read;
      return {
        ...base,
        text: note?.markdown ?? null,
        sha256: note?.revision ?? null,
      };
    }
    case "pdf-text": {
      const sha256 = fileSha(row, excerpt.asset);
      /** An unchanged file holds the passage where it was; only a changed one is read again. */
      if (sha256 !== null && sha256 === excerpt.sourceSha256) {
        return { ...base, text: null, sha256 };
      }
      const text = readers.pdfPage
        ? await readers
            .pdfPage(row.id, excerpt.asset, excerpt.selector.page)
            .catch(() => null)
        : null;
      return { ...base, text, sha256 };
    }
    case "pdf-region":
    case "image-region":
    case "time-span":
      return { ...base, text: null, sha256: fileSha(row, excerpt.asset) };
  }
}

/**
 * How each Excerpt stands in its source right now. Each source is read once,
 * however many of its Excerpts are asked about. Nothing is written: the
 * state is only shown.
 */
export async function viewExcerpts(
  excerpts: ReadonlyArray<Excerpt>,
  readers: SourceReaders = defaultReaders,
): Promise<Array<ExcerptView>> {
  const rows = await sourceRows([
    ...new Set(excerpts.map((excerpt) => excerpt.source)),
  ]);
  const notes = new Map<
    string,
    Promise<{ markdown: string; revision: string | null } | null>
  >();
  return Promise.all(
    excerpts.map(async (excerpt) => {
      const row = rows.get(excerpt.source);
      const source = await sourceFor(excerpt, row, readers, notes);
      const anchor = anchorExcerpt(excerpt, source);
      return {
        excerpt,
        state: anchor.state,
        match: anchor.match,
        sourceTitle: row?.title?.trim() || excerpt.sourceTitle,
      };
    }),
  );
}
