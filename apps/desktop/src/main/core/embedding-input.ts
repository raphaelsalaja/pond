import { createHash } from "node:crypto";
import { saves } from "@pond/schema/db";
import type { NewSave, Save } from "@pond/schema/db";
import { eq } from "drizzle-orm";
import {
  embeddingDocument,
  saveEmbeddingText,
  textEmbeddingVersion,
} from "../../shared/embeddings";
import type { Db } from "../db";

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

export function readEmbeddingInputSave(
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
