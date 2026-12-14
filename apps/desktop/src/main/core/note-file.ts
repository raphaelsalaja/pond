import { execFile } from "node:child_process";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { saves } from "@pond/schema/db";
import type { Save, SaveFile } from "@pond/schema/db";
import {
  classifyLibraryFile,
  libraryFilename,
  storageKindForFormat,
} from "@shared/file-format";
import { lockedNoteFileIndex } from "@shared/locked-note";
import {
  isMarkdownPath,
  joinNoteDocument,
  NOTE_FILE,
  NOTE_MIME_TYPE,
  splitNoteDocument,
} from "@shared/note-document";
import type { NoteDocument } from "@shared/note-document";
import { isNoteSaveRow } from "@shared/note-saves";
import type { QueryResult } from "@shared/query-contracts";
import type { OkFailure } from "@shared/query-contracts-shared";
import { isAuxiliaryKind } from "@shared/save-file-names";
import type { SavesIdInput } from "@shared/saves-contracts-shared";
import type {
  NoteBase,
  NoteFilesInput,
  NoteWriteInput,
} from "@shared/saves-mutation-contracts";
import { decodeTextBytes } from "@shared/text-encoding";
import { eq } from "drizzle-orm";
import mime from "mime-types";
import { ulid } from "ulid";
import { getDb } from "../db";
import { sha256Hex } from "../lib/sha256";
import { saveDir, saveFile } from "../paths";
import { NoteLockedError } from "./note-lock/agent-scope";
import {
  openNote,
  parseSealedNote,
  sealNote,
  serializeSealedNote,
} from "./note-lock/note-envelope";
import type { SealedNote } from "./note-lock/note-envelope";
import { requireLibraryKey } from "./note-lock/session";
import { mergeNoteText } from "./note-merge";
import {
  captureNoteVersion,
  isSealedVersionName,
  readNoteVersion as readNoteVersionOnDisk,
} from "./note-versions";
import { persistSave } from "./persist-save";
import type { WriteFileArgs } from "./pipeline/workers/apply";
import { readLibraryMedia } from "./storage/library-media-storage";

export interface NoteRead {
  markdown: string;
  frontmatter: string;
  /** The file's path in the Save's folder, once the Note has one. */
  path: string | null;
  /** The file's hash as it was read, or nothing when the Note has no readable file yet. */
  revision: string | null;
}

export type NoteWrite =
  | { kind: "body"; markdown: string; base?: NoteBase }
  | { kind: "source"; source: string }
  | { kind: "append"; markdown: string };

export type NoteWriteResult =
  | { ok: true; revision: string | null; merged?: string }
  | { ok: false; error: string };

function noteWriteSuccess(
  revision: string | null,
  merged: string | undefined,
): NoteWriteResult {
  const result: Extract<NoteWriteResult, { ok: true }> = {
    ok: true,
    revision,
  };
  if (merged) result.merged = merged;
  return result;
}

/** A Save edited as a Note: a text Save with no file, or one whose text lives in a Markdown Asset or, once locked, a sealed envelope. */
function noteFileIndex(row: Pick<Save, "files">): number {
  const locked = lockedNoteFileIndex(row);
  if (locked >= 0) return locked;
  return row.files.findIndex(
    (file) => !isAuxiliaryKind(file.kind) && isMarkdownPath(file.path),
  );
}

function isLockedFile(file: SaveFile | undefined): boolean {
  return lockedNoteFileIndex({ files: file ? [file] : [] }) === 0;
}

/** A Note's file as read: its bytes, its text and, for a locked Note, the envelope the text was opened from. */
interface NoteFileText {
  bytes: Buffer;
  text: string;
  sealed: SealedNote | null;
}

/**
 * Reads the Note's file. A locked Note's text is opened with the unlock
 * session's key, and only in memory; without one this throws
 * `NoteLockedError`. A missing plain file reads as null; a missing locked
 * file throws, so nothing writes a fresh plaintext file in its place.
 */
async function readNoteFile(
  id: string,
  file: SaveFile,
): Promise<NoteFileText | null> {
  const bytes = await readLibraryMedia(saveFile(id, file.path)).catch(
    () => null,
  );
  if (!isLockedFile(file)) {
    return bytes
      ? { bytes, text: decodeTextBytes(bytes).text, sealed: null }
      : null;
  }
  if (!bytes) throw new Error("This locked Note's file is missing.");
  const sealed = parseSealedNote(bytes.toString("utf8"));
  return { bytes, text: openNote(requireLibraryKey(), id, sealed), sealed };
}

/** The bytes a Note's file holds for `text`: the text itself, or for a locked Note a new seal under the Note's own content key. */
function noteFileBytes(
  id: string,
  current: NoteFileText | null,
  text: string,
): Buffer {
  if (!current?.sealed) return Buffer.from(text, "utf8");
  const sealed = sealNote(requireLibraryKey(), id, text, current.sealed);
  return Buffer.from(serializeSealedNote(sealed), "utf8");
}

const OPEN_FAILED = "Pond couldn't open this locked Note.";

/** The reason a locked Note couldn't be read or written, for the editor. */
function noteFailure(message: string): OkFailure {
  return { ok: false, error: message };
}

const queues = new Map<string, Promise<unknown>>();

/** One Note's reads and writes run in order, so a slow write never lands after a newer one. */
export function serialized<T>(id: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(id) ?? Promise.resolve();
  const next = previous.then(run, run);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  queues.set(id, settled);
  void settled.then(() => {
    if (queues.get(id) === settled) queues.delete(id);
  });
  return next;
}

async function loadRow(id: string): Promise<Save | null> {
  const db = await getDb();
  return db.select().from(saves).where(eq(saves.id, id)).get() ?? null;
}

async function writeInPlace(
  id: string,
  file: SaveFile,
  bytes: Buffer,
): Promise<SaveFile> {
  const temp = join(saveDir(id), `.note-${ulid()}.tmp`);
  try {
    await writeFile(temp, bytes);
    await rename(temp, saveFile(id, file.path));
  } finally {
    await rm(temp, { force: true });
  }
  return { ...file, size: bytes.byteLength, sha256: sha256Hex(bytes) };
}

function replaceFile(
  files: ReadonlyArray<SaveFile>,
  index: number,
  next: SaveFile,
): Array<SaveFile> {
  return files.map((file, i) => (i === index ? next : file));
}

function sameText(a: string | null | undefined, b: string): boolean {
  return (a?.trim() ?? "") === b.trim();
}

/**
 * Reads a Note's Markdown. The file is the source of truth: when it was
 * edited in another app, or the Save's description drifted from it, the
 * description and the file's size and hash follow the file. Reading never
 * writes the file.
 */
export function readNote(id: string): Promise<NoteRead | null> {
  return serialized(id, async () => {
    const row = await loadRow(id);
    if (!row) return null;
    const index = noteFileIndex(row);
    const file = row.files[index];
    if (!file) {
      return {
        markdown: row.description ?? "",
        frontmatter: "",
        path: null,
        revision: null,
      };
    }
    const read = await readNoteFile(id, file);
    if (!read) {
      return {
        markdown: row.description ?? "",
        frontmatter: "",
        path: file.path,
        revision: null,
      };
    }
    const { bytes } = read;
    const document = splitNoteDocument(read.text, row.title);
    const hash = sha256Hex(bytes);
    const changedOutside = file.sha256 !== hash;
    /** A locked Note's body is never mirrored for search: the description stays empty. */
    const description = read.sealed ? null : document.body || null;
    if (changedOutside || !sameText(row.description, description ?? "")) {
      const patch: Partial<Save> = { description };
      if (changedOutside) {
        patch.editedAt = new Date();
        patch.files = replaceFile(row.files, index, {
          ...file,
          size: bytes.byteLength,
          sha256: hash,
        });
      }
      await persistSave(id, patch, {
        actorReason: "note:read-file",
        writeInfo: true,
      });
    }
    return {
      markdown: document.body,
      frontmatter: document.frontmatter,
      path: file.path,
      revision: hash,
    };
  });
}

/** The file a write leaves: a body edit keeps the file's frontmatter and heading; a source edit keeps only the heading the title field shows. */
type NoteFileWrite =
  | { kind: "body"; markdown: string }
  | { kind: "source"; source: string };

function nextFileText(
  current: NoteDocument,
  write: NoteFileWrite,
  title: string | null,
): string {
  if (write.kind === "body") {
    return joinNoteDocument({ ...current, body: write.markdown }, title);
  }
  const source = splitNoteDocument(write.source, null);
  return joinNoteDocument({ ...source, heading: current.heading }, title);
}

/**
 * Writes a Note's Markdown to its file and mirrors the body into the Save's
 * description for search. A Note without a file gets one on its first edit
 * with text in it.
 */
export function writeNote(
  id: string,
  write: NoteWrite,
): Promise<NoteWriteResult> {
  return serialized(id, () => writeNoteInner(id, write));
}

async function writeNoteInner(
  id: string,
  write: NoteWrite,
): Promise<NoteWriteResult> {
  const row = await loadRow(id);
  if (!row || row.deletedAt) {
    return { ok: false, error: "This Note is no longer in the Library." };
  }
  const index = noteFileIndex(row);
  const file = row.files[index];
  let existing: NoteFileText | null;
  try {
    existing = file ? await readNoteFile(id, file) : null;
  } catch (error) {
    return noteFailure(error instanceof Error ? error.message : OPEN_FAILED);
  }
  const current = existing
    ? splitNoteDocument(existing.text, row.title)
    : { frontmatter: "", heading: false, body: row.description ?? "" };
  const revision = existing ? sha256Hex(existing.bytes) : null;
  let merged: string | undefined;
  let resolved: NoteFileWrite;
  if (write.kind === "source") {
    resolved = write;
  } else {
    let body = write.markdown;
    if (write.kind === "body") {
      if (write.base && write.base.revision !== revision) {
        body = mergeNoteText(write.base.markdown, write.markdown, current.body);
        if (body !== write.markdown) merged = body;
      }
    } else {
      const addition = write.markdown.trim();
      const before = current.body.trimEnd();
      body = before && addition ? `${before}\n\n${addition}` : addition;
    }
    resolved = { kind: "body", markdown: body };
  }
  const text = nextFileText(current, resolved, row.title);
  if (existing?.sealed && existing.text === text) {
    return noteWriteSuccess(revision, merged);
  }
  let bytes: Buffer;
  try {
    bytes = noteFileBytes(id, existing, text);
  } catch (error) {
    return noteFailure(error instanceof Error ? error.message : OPEN_FAILED);
  }
  const writtenRevision = sha256Hex(bytes);
  /** Read back the way `readNote` reads it, so the two never disagree about the body. A locked Note mirrors nothing. */
  const description = existing?.sealed
    ? null
    : splitNoteDocument(text, row.title).body.trim() || null;
  const editedAt = new Date();

  if (file) {
    if (existing && existing.text !== text) {
      await captureNoteVersion(id, existing.bytes, {
        sealed: existing.sealed !== null,
      });
    }
    const next = await writeInPlace(id, file, bytes);
    const updated = await persistSave(
      id,
      { description, editedAt, files: replaceFile(row.files, index, next) },
      { actorReason: "user:edit-note", writeInfo: true },
    );
    return updated
      ? noteWriteSuccess(writtenRevision, merged)
      : { ok: false, error: "Couldn't save this Note." };
  }
  if (!text.trim()) {
    const updated = await persistSave(
      id,
      { description, editedAt },
      { actorReason: "user:edit-note" },
    );
    return updated
      ? noteWriteSuccess(null, merged)
      : { ok: false, error: "Couldn't save this Note." };
  }
  const updated = await persistSave(
    id,
    { description, editedAt },
    {
      actorReason: "user:edit-note",
      newFiles: [
        {
          kind: "text_file",
          filename: NOTE_FILE,
          bytes: Buffer.from(text, "utf8"),
          mimeType: NOTE_MIME_TYPE,
        },
      ],
    },
  );
  return updated
    ? noteWriteSuccess(writtenRevision, merged)
    : { ok: false, error: "Couldn't save this Note." };
}

/**
 * Adds Markdown to the end of a Note. `prepare` runs inside the Note's own
 * queue, so files it adds can't race a write that carries the old file list.
 */
export function appendNote(
  id: string,
  prepare: (row: Save) => Promise<string>,
): Promise<NoteWriteResult> {
  return serialized(id, async () => {
    const row = await loadRow(id);
    /** Only a Note: a plain text file would gain a `note.md` beside it. */
    const note =
      row && !row.deletedAt && row.source === "local" && isNoteSaveRow(row);
    if (!row || !note) {
      return { ok: false, error: "This Note can't be changed." };
    }
    if (lockedNoteFileIndex(row) >= 0) {
      return {
        ok: false,
        error: "Locked Notes can't take blocks from other Notes.",
      };
    }
    const markdown = await prepare(row);
    return writeNoteInner(id, { kind: "append", markdown });
  });
}

/**
 * Puts a version back through the Note's own write path, so the file, the
 * Save's search text, and its hash never disagree. The text it replaces is
 * kept as a version first, even inside a settling window: a restore never
 * loses words either.
 */
export function restoreNoteVersion(
  id: string,
  name: string,
): Promise<NoteWriteResult> {
  return serialized(id, async () => {
    let source: string | null;
    let existing: NoteFileText | null;
    try {
      source = await readNoteVersionText(id, name);
      if (source === null) {
        return { ok: false, error: "That version is no longer there." };
      }
      const row = await loadRow(id);
      if (!row || row.deletedAt) {
        return { ok: false, error: "This Note is no longer in the Library." };
      }
      const file = row.files[noteFileIndex(row)];
      existing = file ? await readNoteFile(id, file) : null;
    } catch (error) {
      return noteFailure(error instanceof Error ? error.message : OPEN_FAILED);
    }
    if (existing && existing.text === source) {
      return { ok: true, revision: sha256Hex(existing.bytes) };
    }
    if (existing) {
      await captureNoteVersion(id, existing.bytes, {
        force: true,
        sealed: existing.sealed !== null,
      });
    }
    return writeNoteInner(id, { kind: "source", source });
  });
}

/**
 * Keeps the Note's file as it stands now as a version, inside a settling
 * window too, before an edit Pond makes for the user takes text out of it.
 * A Note with no file has nothing to keep.
 */
export function captureNoteFile(id: string): Promise<void> {
  return serialized(id, async () => {
    const row = await loadRow(id);
    const file = row?.files[noteFileIndex(row)];
    if (!file) return;
    const bytes = await readLibraryMedia(saveFile(id, file.path));
    await captureNoteVersion(id, bytes, {
      force: true,
      sealed: isLockedFile(file),
    });
  });
}

/** Moves a Note's leading `# Title` along with a rename, when it repeated the old title. */
export function retitleNote(
  id: string,
  previous: string | null,
): Promise<void> {
  return serialized(id, async () => {
    const row = await loadRow(id);
    if (!row || !previous?.trim()) return;
    if (previous.trim() === row.title?.trim()) return;
    const index = noteFileIndex(row);
    const file = row.files[index];
    if (!file) return;
    /** A locked Note's heading moves only while it's unlocked; a closed one keeps its old heading. */
    const read = await readNoteFile(id, file).catch(() => null);
    if (!read) return;
    const document = splitNoteDocument(read.text, previous);
    if (!document.heading) return;
    const next = await writeInPlace(
      id,
      file,
      noteFileBytes(id, read, joinNoteDocument(document, row.title)),
    );
    await persistSave(
      id,
      { files: replaceFile(row.files, index, next) },
      { actorReason: "note:write-file", writeInfo: true },
    );
  });
}

export type NoteFileSource =
  | { sourcePath: string }
  | { bytes: Buffer; filename: string };

export interface AddedNoteFile {
  /** The file's path in the Save's folder, which the Note links to as a relative path. */
  path: string;
  name: string;
  image: boolean;
}

/**
 * Copies files into a Note's own folder so the Note keeps working when the
 * originals move or the Library does. A file the Note already holds, by
 * hash, is linked again instead of copied twice.
 */
export function addNoteFiles(
  id: string,
  sources: ReadonlyArray<NoteFileSource>,
): Promise<
  { ok: true; files: Array<AddedNoteFile> } | { ok: false; error: string }
> {
  return serialized(id, async () => {
    const row = await loadRow(id);
    if (!row || row.deletedAt) {
      return { ok: false, error: "This Note is no longer in the Library." };
    }
    if (lockedNoteFileIndex(row) >= 0) {
      return { ok: false, error: "Locked Notes can't hold images or files." };
    }
    const prepared = await Promise.all(
      sources.map(async (source) => {
        const bytes =
          "bytes" in source
            ? source.bytes
            : await readFile(source.sourcePath).catch(() => null);
        const name = libraryFilename(
          "bytes" in source ? source.filename : source.sourcePath,
          "file.bin",
        );
        return bytes && bytes.byteLength > 0 ? { bytes, name } : null;
      }),
    );
    const readable = prepared.filter((item) => item !== null);
    if (readable.length === 0) {
      return { ok: false, error: "Pond couldn't read those files." };
    }
    const results: Array<AddedNoteFile | { pending: number }> = [];
    const newFiles: Array<WriteFileArgs> = [];
    for (const item of readable) {
      const hash = sha256Hex(item.bytes);
      const format = classifyLibraryFile(
        item.name,
        mime.lookup(item.name) || null,
      );
      const existing = row.files.find(
        (file) => file.sha256 === hash && !isAuxiliaryKind(file.kind),
      );
      if (existing) {
        results.push({
          path: existing.path,
          name: item.name,
          image: format.mediaType === "image",
        });
        continue;
      }
      results.push({ pending: newFiles.length });
      newFiles.push({
        kind: storageKindForFormat(format),
        filename: item.name,
        bytes: item.bytes,
        mimeType: format.mimeType,
      });
    }
    const before = new Set(row.files.map((file) => file.path));
    const updated = newFiles.length
      ? await persistSave(
          id,
          {},
          { actorReason: "user:add-note-files", newFiles },
        )
      : row;
    if (!updated) return { ok: false, error: "Couldn't add those files." };
    const written = updated.files.filter((file) => !before.has(file.path));
    const files = results.flatMap((result): Array<AddedNoteFile> => {
      if (!("pending" in result)) return [result];
      const file = written[result.pending];
      const source = newFiles[result.pending];
      if (!file || !source) return [];
      return [
        {
          path: file.path,
          name: source.filename,
          image:
            classifyLibraryFile(file.path, file.mimeType ?? null).mediaType ===
            "image",
        },
      ];
    });
    return { ok: true, files };
  });
}

const execFileAsync = promisify(execFile);

/**
 * Lets the user pick part of the screen with macOS's own screenshot tool.
 * Pressing Escape takes no picture, which isn't an error.
 */
export async function captureScreenshot(): Promise<
  { ok: true; bytes: Buffer | null } | { ok: false; error: string }
> {
  if (process.platform !== "darwin") {
    return { ok: false, error: "Insert Screenshot is only on macOS." };
  }
  const directory = await mkdtemp(join(tmpdir(), "pond-note-shot-"));
  const path = join(directory, "Screenshot.png");
  try {
    await execFileAsync("/usr/sbin/screencapture", ["-i", "-x", path]);
    const bytes = await readFile(path).catch(() => null);
    return { ok: true, bytes: bytes && bytes.byteLength > 0 ? bytes : null };
  } catch {
    return { ok: false, error: "Pond couldn't take a screenshot." };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Adds files to a Note from dropped paths, a fresh screenshot, or the clipboard's image. */
export async function addNoteFilesFrom(
  params: SavesIdInput & NoteFilesInput,
  clipboardPng: () => Promise<Buffer | null>,
): Promise<QueryResult<"saves.addNoteFiles">> {
  if ("paths" in params) {
    return addNoteFiles(
      params.id,
      params.paths.map((sourcePath) => ({ sourcePath })),
    );
  }
  if ("screenshot" in params) {
    const shot = await captureScreenshot();
    if (!shot.ok) return shot;
    if (!shot.bytes) return { ok: true, files: [] };
    return addNoteFiles(params.id, [
      { bytes: shot.bytes, filename: "Screenshot.png" },
    ]);
  }
  const png = await clipboardPng();
  if (!png) return { ok: false, error: "There's no image on the clipboard." };
  return addNoteFiles(params.id, [
    { bytes: png, filename: "Pasted Image.png" },
  ]);
}

/** The Note's Markdown for the editor, or why it can't be read. */
export async function readNoteResult(
  id: string,
): Promise<QueryResult<"saves.readNote">> {
  let note: NoteRead | null;
  try {
    note = await readNote(id);
  } catch (error) {
    if (error instanceof NoteLockedError)
      return noteFailure(error instanceof Error ? error.message : OPEN_FAILED);
    throw error;
  }
  return note
    ? { ok: true, ...note }
    : { ok: false, error: "This Note is no longer in the Library." };
}

/** Writes the editor's body, or the whole file when it was edited as source. */
export function writeNoteFrom(
  params: SavesIdInput & NoteWriteInput,
): Promise<QueryResult<"saves.writeNote">> {
  return writeNote(
    params.id,
    "source" in params
      ? { kind: "source", source: params.source }
      : { kind: "body", markdown: params.markdown, base: params.base },
  );
}

export async function retitleNoteResult(
  id: string,
  previous: string | null,
): Promise<QueryResult<"saves.retitleNote">> {
  await retitleNote(id, previous);
  return { ok: true };
}

/**
 * A version's whole Markdown file, frontmatter included, or null when it is
 * not there. A locked Note's sealed version opens only in memory, with the
 * unlock session's key.
 */
export async function readNoteVersionText(
  id: string,
  name: string,
): Promise<string | null> {
  const text = await readNoteVersionOnDisk(id, name);
  if (text === null || !isSealedVersionName(name)) return text;
  return openNote(requireLibraryKey(), id, parseSealedNote(text));
}

export async function readNoteVersionResult(
  id: string,
  name: string,
): Promise<QueryResult<"saves.readNoteVersion">> {
  try {
    const source = await readNoteVersionText(id, name);
    return source === null
      ? { ok: false, error: "That version is no longer there." }
      : { ok: true, source };
  } catch (error) {
    return noteFailure(error instanceof Error ? error.message : OPEN_FAILED);
  }
}
