import { createHash } from "node:crypto";
import { saves } from "@pond/schema/db";
import type { NewSave, Save } from "@pond/schema/db";
import type Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  embeddingDocument,
  saveEmbeddingText,
  textEmbeddingVersion,
} from "../../shared/embeddings";
import { isLockedNote } from "../../shared/locked-note";
import type { Db } from "../db";
import {
  DOCUMENT_EXCERPT_CHARS,
  documentTextExcerpt,
} from "./document-text/document-text";
import {
  removeLibraryTextVector,
  vectorSlot,
  writeLibraryTextVector,
} from "./text-embedding/library-vector";
import { parseJsonVector, syncVec } from "./vec-index";

/**
 * Every Save field the text embedding reads. Document text lives in its own table, and the
 * document text worker clears the vector itself when that text changes.
 */
export const EMBEDDING_INPUT_FIELDS = [
  "title",
  "description",
  "notes",
  "author",
  "tags",
  "caption",
  "ocrText",
  "transcript",
] as const satisfies ReadonlyArray<keyof Save>;

type EmbeddingInputField = (typeof EMBEDDING_INPUT_FIELDS)[number];
type EmbeddingInputSave = Pick<Save, EmbeddingInputField>;

function readEmbeddingInputSave(
  db: Db,
  id: string,
): EmbeddingInputSave | undefined {
  return db
    .select({
      title: saves.title,
      description: saves.description,
      notes: saves.notes,
      author: saves.author,
      tags: saves.tags,
      caption: saves.caption,
      ocrText: saves.ocrText,
      transcript: saves.transcript,
    })
    .from(saves)
    .where(eq(saves.id, id))
    .get();
}

export interface EmbeddingDocument {
  title: string | null;
  text: string;
  /** Null when the Save is gone. */
  input: string | null;
  /**
   * The fingerprint of everything the vector is built from. `input` leaves document text out,
   * so this is what tells one computer that another's vector was built from the same words.
   */
  content: string | null;
}

/** The text a Save's vector is built from, with the fingerprint to record beside the vector. */
export function readEmbeddingDocument(db: Db, id: string): EmbeddingDocument {
  const save = readEmbeddingInputSave(db, id);
  if (!save) return { title: null, text: "", input: null, content: null };
  const text = saveEmbeddingText({
    ...save,
    documentText: documentTextExcerpt(db.$raw, id, DOCUMENT_EXCERPT_CHARS),
  });
  return {
    title: save.title,
    text,
    input: embeddingInputFingerprint(save),
    content: createHash("sha256")
      .update(
        `${textEmbeddingVersion()}\n${embeddingDocument(save.title, text)}`,
      )
      .digest("hex"),
  };
}

export interface TextEmbeddingWrite {
  id: string;
  embedding: Array<number> | null;
  embeddingModel: string | null;
  /** The fingerprint read with the text, so text that changed since is noticed. */
  embeddingInput: string | null;
  /** The fingerprint of everything the vector was built from, read with the text. Without it the Library keeps no copy. */
  content?: string | null;
  /** The vector came from the Library's own file, which is left as it is. */
  fromLibrary?: boolean;
}

/**
 * Stores a Save's text vector and indexes it, and keeps it in the Library for other computers.
 * Resolves to the input recorded with it, and to whether anything was written.
 */
export async function recordTextEmbedding(
  db: Db,
  write: TextEmbeddingWrite,
): Promise<{ embeddingInput: string | null; written: boolean }> {
  const current = readEmbeddingInputSave(db, write.id);
  /** Text that changed while the vector was built leaves no input recorded, so the Save is embedded again. */
  const embeddingInput =
    current &&
    write.embeddingModel !== null &&
    write.embeddingInput === embeddingInputFingerprint(current)
      ? write.embeddingInput
      : null;
  /** A vector built before a Note was locked came from its words; one built since matches what the row holds now. */
  if (
    write.embedding !== null &&
    embeddingInput === null &&
    (await (await import("./note-lock/locked-notes")).isLockedNoteId(write.id))
  ) {
    return { embeddingInput, written: false };
  }
  await db
    .update(saves)
    .set({
      embedding: write.embedding,
      embeddingModel: write.embeddingModel,
      embeddingInput,
    })
    .where(eq(saves.id, write.id));
  syncVec(
    db.$raw,
    "text",
    write.id,
    parseJsonVector(write.embedding),
    write.embeddingModel,
  );
  const slot = write.fromLibrary ? null : vectorSlot(db, write.id);
  if (slot) {
    /**
     * A vector whose words changed meanwhile describes nothing the Library holds, so it stays
     * out. So does a locked Note's: nothing made from one leaves this computer.
     */
    if (
      write.embedding &&
      write.embeddingModel &&
      embeddingInput &&
      write.content &&
      !isLockedNote(slot)
    ) {
      await writeLibraryTextVector(slot, {
        model: write.embeddingModel,
        input: write.content,
        vector: write.embedding,
      });
    } else if (write.embedding === null) {
      await removeLibraryTextVector(slot);
    }
  }
  return { embeddingInput, written: true };
}

const EmbeddedRowSchema = z.object({ id: z.string() });
/** SQLite takes a bounded number of values in one statement. */
const CLEAR_PAGE = 200;

/**
 * Forgets the text vectors of these Saves, or of every Save, so they are built again. Returns the
 * Saves that had one. Their files in the Library are the caller's to remove.
 */
export function clearTextEmbeddings(
  sqlite: Database.Database,
  ids?: ReadonlyArray<string>,
): Array<string> {
  const embedded = (where: string, values: ReadonlyArray<string>) =>
    z
      .array(EmbeddedRowSchema)
      .parse(
        sqlite
          .prepare(
            `SELECT id FROM saves WHERE embedding_model IS NOT NULL${where}`,
          )
          .all(...values),
      )
      .map((row) => row.id);
  const targets: Array<string> = [];
  if (ids && ids.length > 0) {
    for (let at = 0; at < ids.length; at += CLEAR_PAGE) {
      const page = ids.slice(at, at + CLEAR_PAGE);
      targets.push(
        ...embedded(` AND id IN (${page.map(() => "?").join(", ")})`, page),
      );
    }
  } else {
    targets.push(...embedded("", []));
  }
  const clear = sqlite.prepare(
    "UPDATE saves SET embedding = NULL, embedding_model = NULL, embedding_input = NULL WHERE id = ?",
  );
  sqlite.transaction(() => {
    for (const id of targets) {
      clear.run(id);
      syncVec(sqlite, "text", id, null, null);
    }
  })();
  return targets;
}

/** The Save's part of the text the embedder reads, before any document text is added. */
export function saveEmbeddingInputText(save: EmbeddingInputSave): string {
  return embeddingDocument(save.title, saveEmbeddingText(save));
}

/** Covers the preprocessing version too, so a change to how the text is built never matches an older vector. */
export function embeddingInputFingerprint(save: EmbeddingInputSave): string {
  return createHash("sha256")
    .update(`${textEmbeddingVersion()}\n${saveEmbeddingInputText(save)}`)
    .digest("hex");
}

/**
 * A patch that changes the text a Save was embedded from also clears its recorded input, so
 * the Save is embedded again. Writing back the same text, as a repeated OCR pass does, or
 * changing text past the length the embedder reads, leaves the vector alone.
 */
export function withEmbeddingInputCheck<Patch extends Partial<NewSave>>(
  current: Save,
  patch: Patch,
): Patch {
  if (current.embeddingInput === null || patch.embeddingInput !== undefined) {
    return patch;
  }
  const next: EmbeddingInputSave = {
    title: current.title,
    description: current.description,
    notes: current.notes,
    author: current.author,
    tags: current.tags,
    caption: current.caption,
    ocrText: current.ocrText,
    transcript: current.transcript,
  };
  let touched = false;
  for (const field of EMBEDDING_INPUT_FIELDS) {
    if (patch[field] === undefined) continue;
    touched = true;
    Object.assign(next, { [field]: patch[field] });
  }
  if (!touched) return patch;
  if (embeddingInputFingerprint(next) === current.embeddingInput) return patch;
  return { ...patch, embeddingInput: null };
}
