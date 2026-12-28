import { access, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import log from "electron-log/main.js";
import { z } from "zod";
import { embeddingDimensions } from "../../../shared/embeddings";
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
  /** The fingerprint of the words it was built from. */
  input: string;
  vector: Array<number>;
}

const StoredSchema = z.object({
  text: z.object({
    model: z.string().min(1),
    input: z.string().min(1),
    /** 32-bit little-endian floats in base64, a quarter the size of the numbers written out. */
    vector: z.string().min(1),
  }),
});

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
  id: string,
  root?: string,
): Promise<LibraryTextVector | null> {
  const read = await readBundleJsonAsync(vectorPath(id, root)).catch(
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

/**
 * Keeps a Save's vector in the Library. A file that already holds this model and input is left
 * alone, so two computers that built the same vector don't hand each other a changed file.
 */
export async function writeLibraryTextVector(
  id: string,
  stored: LibraryTextVector,
  root?: string,
): Promise<void> {
  const file = vectorPath(id, root);
  try {
    /** A folder without its record was purged, possibly on another computer. Writing here would recreate it. */
    if (!(await exists(join(dirname(file), INFO_FILE)))) return;
    const held = await readLibraryTextVector(id, root);
    if (held?.model === stored.model && held.input === stored.input) return;
    await writeBundleJsonAsync(file, {
      text: {
        model: stored.model,
        input: stored.input,
        vector: encodeVector(stored.vector),
      },
    });
  } catch (error) {
    log.warn("[pond text embedding] vector file write failed", id, error);
  }
}

export async function removeLibraryTextVector(
  id: string,
  root?: string,
): Promise<void> {
  await rm(vectorPath(id, root), { force: true }).catch((cause: unknown) => {
    log.warn("[pond text embedding] vector file removal failed", id, cause);
  });
}
