import { randomBytes } from "node:crypto";
import { z } from "zod";
import { FORMAT_VERSION, associatedData, open, seal } from "./cipher";
import type { LibraryKey } from "./library-key";

const CONTENT_KEY_BYTES = 32;

const Base64Schema = z.string().regex(/^[A-Za-z0-9_-]+$/);

const SealedNoteSchema = z.object({
  version: z.literal(FORMAT_VERSION),
  keyId: Base64Schema,
  contentKey: z.object({ nonce: Base64Schema, wrapped: Base64Schema }),
  body: z.object({ nonce: Base64Schema, ciphertext: Base64Schema }),
});

/** A locked Note body as it sits on disk. A Note version is an earlier copy of the same envelope. */
export type SealedNote = z.infer<typeof SealedNoteSchema>;

type EnvelopeProblem = "damaged" | "newer" | "other-library";

const MESSAGES: Record<EnvelopeProblem, string> = {
  damaged: "This locked Note is damaged and can't be opened.",
  newer: "This locked Note needs a newer version of Pond.",
  "other-library": "This Note was locked in another Library.",
};

/** The envelope cannot be opened with this key, for the reason in `problem`. */
export class NoteEnvelopeError extends Error {
  readonly problem: EnvelopeProblem;

  constructor(problem: EnvelopeProblem) {
    super(MESSAGES[problem]);
    this.name = "NoteEnvelopeError";
    this.problem = problem;
  }
}

function contentKeyData(keyId: string, noteId: string): Buffer {
  return associatedData("content-key", keyId, noteId);
}

function bodyData(keyId: string, noteId: string): Buffer {
  return associatedData("note", keyId, noteId);
}

function unwrapContentKey(
  key: LibraryKey,
  noteId: string,
  sealed: SealedNote,
): Buffer {
  if (sealed.keyId !== key.id) throw new NoteEnvelopeError("other-library");
  const contentKey = open(
    key.material(),
    sealed.contentKey.nonce,
    sealed.contentKey.wrapped,
    contentKeyData(key.id, noteId),
  );
  if (!contentKey || contentKey.length !== CONTENT_KEY_BYTES) {
    throw new NoteEnvelopeError("damaged");
  }
  return contentKey;
}

function wrapContentKey(
  key: LibraryKey,
  noteId: string,
  contentKey: Buffer,
): SealedNote["contentKey"] {
  const { nonce, ciphertext } = seal(
    key.material(),
    contentKey,
    contentKeyData(key.id, noteId),
  );
  return { nonce, wrapped: ciphertext };
}

/**
 * Encrypts a Note body. Pass the Note's current envelope as `previous` to keep its content key,
 * so every version of one Note shares one key; leave it out the first time a Note is locked.
 */
export function sealNote(
  key: LibraryKey,
  noteId: string,
  text: string,
  previous?: SealedNote,
): SealedNote {
  const contentKey = previous
    ? unwrapContentKey(key, noteId, previous)
    : randomBytes(CONTENT_KEY_BYTES);
  const plaintext = Buffer.from(text, "utf8");
  try {
    return {
      version: FORMAT_VERSION,
      keyId: key.id,
      contentKey:
        previous?.contentKey ?? wrapContentKey(key, noteId, contentKey),
      body: seal(contentKey, plaintext, bodyData(key.id, noteId)),
    };
  } finally {
    contentKey.fill(0);
    plaintext.fill(0);
  }
}

/** Decrypts a Note body. Throws instead of returning text that failed authentication. */
export function openNote(
  key: LibraryKey,
  noteId: string,
  sealed: SealedNote,
): string {
  const contentKey = unwrapContentKey(key, noteId, sealed);
  try {
    const plaintext = open(
      contentKey,
      sealed.body.nonce,
      sealed.body.ciphertext,
      bodyData(key.id, noteId),
    );
    if (!plaintext) throw new NoteEnvelopeError("damaged");
    const text = plaintext.toString("utf8");
    plaintext.fill(0);
    return text;
  } finally {
    contentKey.fill(0);
  }
}

/** Reads an envelope file's text. Needs no key, so it can tell a damaged file from a wrong key. */
export function parseSealedNote(text: string): SealedNote {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new NoteEnvelopeError("damaged");
  }
  const version = z.looseObject({ version: z.number() }).safeParse(json);
  if (version.success && version.data.version > FORMAT_VERSION) {
    throw new NoteEnvelopeError("newer");
  }
  const parsed = SealedNoteSchema.safeParse(json);
  if (!parsed.success) throw new NoteEnvelopeError("damaged");
  return parsed.data;
}

export function serializeSealedNote(sealed: SealedNote): string {
  return `${JSON.stringify(sealed, null, 2)}\n`;
}
