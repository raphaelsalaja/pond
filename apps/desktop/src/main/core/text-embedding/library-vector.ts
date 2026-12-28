import { access, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import { eq } from "drizzle-orm";
import log from "electron-log/main.js";
import { z } from "zod";
import { embeddingDimensions } from "../../../shared/embeddings";
import type { Db } from "../../db";
import {
  readBundleJsonAsync,
  writeBundleJsonAsync,
} from "../../lib/library-config";
import { INFO_FILE, VECTOR_FILE } from "../../lib/library-format";
import { saveDirIn, saveFile } from "../../paths";

/** A Save's text vector as the Library keeps it, for every computer that opens the Library. */
export interface LibraryTextVector {
  /** The model and preprocessing version the vector came from. */
  model: string;
  /** The fingerprint of every word it was built from, document text included. */
  input: string;
  vector: Array<number>;
}

/** The Save a vector belongs to, with the files that are the Save's own. */
export type VectorSlot = Pick<Save, "id" | "files">;

const StoredSchema = z.object({
  text: z.object({
    model: z.string().min(1),
    input: z.string().min(1),
    /** 32-bit little-endian floats in base64, a quarter the size of the numbers written out. */
    vector: z.string().min(1),
  }),
});

/**
 * What sync tools call the second copy when two computers wrote the file at once: iCloud's
 * `embedding 2.json`, Google Drive's `embedding (1).json`, Dropbox's
 * `embedding (… conflicted copy …).json` and Syncthing's
 * `embedding.sync-conflict-20261228-175734-ABCDEFG.json`. OneDrive's `embedding-NAME.json` is
 * left out: any name a person gives a file fits it.
 */
const COPY_NAME =
  /^embedding(?: \d+| \(\d+\)| \((?:[^()]* )?conflicted copy(?: [^()]*)?\)|\.sync-conflict-\d{8}-\d{6}-[a-z0-9]+)\.json$/i;

/**
 * A file name as two folders can be compared by it: macOS and Windows ignore case, and a
 * synced folder can spell an accented name composed or decomposed.
 */
export function fileNameKey(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

/** Whether a name in a Save folder is the vector file or a sync tool's conflicted copy of it. */
export function isVectorFileName(name: string): boolean {
  const key = fileNameKey(name);
  return key === VECTOR_FILE || COPY_NAME.test(key);
}

function vectorPath(id: string, root?: string): string {
  return root
    ? join(saveDirIn(root, id), VECTOR_FILE)
    : saveFile(id, VECTOR_FILE);
}

function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

/** The Save's own files, by the name they are compared by. */
export function ownFileNames(slot: Pick<Save, "files">): Set<string> {
  return new Set((slot.files ?? []).map((file) => fileNameKey(file.path)));
}

/**
 * A Save keeps its originals under their own names, and one saved before this file existed can
 * be called `embedding.json`. That file is the Save's, so the Library keeps no vector for it.
 */
function nameTaken(slot: VectorSlot): boolean {
  return ownFileNames(slot).has(VECTOR_FILE);
}

/** The Save to keep a vector for, or null when the index has no such Save. */
export function vectorSlot(db: Db, id: string): VectorSlot | null {
  return (
    db
      .select({ id: saves.id, files: saves.files })
      .from(saves)
      .where(eq(saves.id, id))
      .get() ?? null
  );
}

export function encodeVector(vector: ReadonlyArray<number>): string {
  const bytes = Buffer.alloc(vector.length * 4);
  vector.forEach((value, at) => bytes.writeFloatLE(value, at * 4));
  return bytes.toString("base64");
}

/** Null unless the text holds exactly the model's number of finite values. */
export function decodeVector(text: string): Array<number> | null {
  const bytes = Buffer.from(text, "base64");
  if (bytes.length !== embeddingDimensions() * 4) return null;
  const vector: Array<number> = [];
  for (let at = 0; at < bytes.length; at += 4) {
    const value = bytes.readFloatLE(at);
    if (!Number.isFinite(value)) return null;
    vector.push(value);
  }
  return vector;
}

/** The vector the Library holds for a Save, or null when it holds none it can read. */
export async function readLibraryTextVector(
  slot: VectorSlot,
  root?: string,
): Promise<LibraryTextVector | null> {
  if (nameTaken(slot)) return null;
  const read = await readBundleJsonAsync(vectorPath(slot.id, root)).catch(
    () => null,
  );
  const parsed = StoredSchema.safeParse(read?.data);
  if (!parsed.success) return null;
  const vector = decodeVector(parsed.data.text.vector);
  if (!vector) return null;
  return {
    model: parsed.data.text.model,
    input: parsed.data.text.input,
    vector,
  };
}

/** Removes the copies a sync tool made when two computers wrote the vector at once. */
async function removeCopies(slot: VectorSlot, root?: string): Promise<void> {
  const dir = dirname(vectorPath(slot.id, root));
  const own = ownFileNames(slot);
  for (const name of await readdir(dir).catch(() => [])) {
    const key = fileNameKey(name);
    if (!COPY_NAME.test(key) || own.has(key)) continue;
    await rm(join(dir, name), { force: true }).catch((cause: unknown) => {
      log.warn("[pond text embedding] vector copy removal failed", name, cause);
    });
  }
}

/**
 * Keeps a Save's vector in the Library. A file that already holds this model and input is left
 * alone, so two computers that built the same vector don't hand each other a changed file.
 */
export async function writeLibraryTextVector(
  slot: VectorSlot,
  stored: LibraryTextVector,
  root?: string,
): Promise<void> {
  if (nameTaken(slot)) return;
  const file = vectorPath(slot.id, root);
  try {
    /** A folder without its record was purged, possibly on another computer. Writing here would recreate it. */
    if (!(await exists(join(dirname(file), INFO_FILE)))) return;
    await removeCopies(slot, root);
    const held = await readLibraryTextVector(slot, root);
    if (held?.model === stored.model && held.input === stored.input) return;
    await writeBundleJsonAsync(file, {
      text: {
        model: stored.model,
        input: stored.input,
        vector: encodeVector(stored.vector),
      },
    });
  } catch (error) {
    log.warn("[pond text embedding] vector file write failed", slot.id, error);
  }
}

/** Removes the Library's vector for a Save, with any conflicted copy of it. */
export async function removeLibraryTextVector(
  slot: VectorSlot,
  root?: string,
): Promise<void> {
  await removeCopies(slot, root);
  if (nameTaken(slot)) return;
  await rm(vectorPath(slot.id, root), { force: true }).catch(
    (cause: unknown) => {
      log.warn(
        "[pond text embedding] vector file removal failed",
        slot.id,
        cause,
      );
    },
  );
}
