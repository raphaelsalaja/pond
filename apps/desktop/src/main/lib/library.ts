import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { extname, join } from "node:path";
import { MEDIA_TYPES, SOURCES } from "@pond/schema/db";
import type { MediaType, NewSave, Save, Source } from "@pond/schema/db";
import { legacyImportOrigin, toImportOrigin } from "@pond/schema/import-origin";
import type { ImportOrigin } from "@pond/schema/import-origin";
import type { RawJson } from "@pond/schema/raw";
import { StoredRawJsonSchema, storedAsRawJson } from "@pond/schema/raw-schema";
import type { TxSaveFile } from "@pond/schema/tx";
import { inferKindFromFilename } from "@shared/save-file-names";
import log from "electron-log/main.js";
import { userError } from "../../shared/user-error";
import { writeLibraryMedia } from "../core/storage/library-media-storage";
import { resolvePaths, saveDir, saveDirIn, saveFile } from "../paths";
import { isForeignInfo, recordInfoWrite } from "./info-ledger";
import type { SaveUserData } from "./library-format";
import {
  applyPatchToInfo,
  INFO_FILE,
  infoDocFromSave,
  infoFilesFromSave,
  mergeIntoNewerInfo,
  SOURCE_FILE,
  StoredInfoDocSchema,
} from "./library-format";
import type {
  InfoDoc,
  InfoFile,
  InfoInbox,
  PersonField,
  StoredInfoDoc,
} from "./library-format";
import { libraryWriteBlock } from "./library-placement";
import { isSaveFolderName } from "./library-sidecars";

interface SaveMetadata {
  id: string;
  source: Source;
  sourceId: string;
  importedFrom: ImportOrigin | null;
  url: string;
  name: string | null;
  annotation: string;
  tags: Array<string>;
  folders: Array<string>;
  ext: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
  btime: number;
  mtime: number;
  importedAt: number;
  isDeleted: boolean;
  deletedAt: number | null;
  files: Array<InfoFile>;
  pond: {
    schemaVersion: number;
    userData?: SaveUserData;
    inbox?: InfoInbox;
    publishedAt?: number | null;
    rawSource?: RawJson | null;
    description?: string | null;
    author?: string | null;
    notes?: string | null;
    mediaType?: MediaType | null;
    coverIndex?: number;
  };
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function decodeFile(file: TxSaveFile) {
  const buf = Buffer.isBuffer(file.bytes)
    ? file.bytes
    : Buffer.from(file.bytes);
  return { filename: file.filename, buf };
}

async function createSaveDirectory(id: string): Promise<string> {
  const blocked = libraryWriteBlock(resolvePaths().libraryRoot);
  if (blocked) throw userError(blocked);
  const dir = saveDir(id);
  await mkdir(dir, { recursive: true });
  return dir;
}

async function writeInfoFiles(
  id: string,
  info: InfoDoc,
  rawSource: RawJson | null | undefined,
  before: string | null,
): Promise<void> {
  const dir = await createSaveDirectory(id);
  const infoPath = join(dir, INFO_FILE);
  const text = JSON.stringify(info, null, 2);
  await writeFile(infoPath, text);
  recordInfoWrite(infoPath, before, text);
  const sourcePath = join(dir, SOURCE_FILE);
  if (rawSource === null || rawSource === undefined) {
    await unlink(sourcePath).catch(() => {});
  } else {
    await writeFile(sourcePath, JSON.stringify(rawSource, null, 2));
  }
}

export function mergeWrittenFiles(
  files: Array<InfoFile>,
  written: Array<{ filename: string; buf: Buffer }>,
): Array<InfoFile> {
  const entries = new Map(files.map((file) => [file.path, file]));
  for (const file of written) {
    entries.set(file.filename, {
      kind: inferKindFromFilename(file.filename),
      ...entries.get(file.filename),
      path: file.filename,
      sha256: sha256(file.buf),
      size: file.buf.length,
    });
  }
  return [...entries.values()];
}

/**
 * Writes a Save's record from its index row. When the file changed since the index
 * last read it, the file keeps its Folders and the fields people edit, except those in
 * `changed`, so a Mac that hasn't caught up never writes older values over newer ones.
 */
export async function writeSaveInfo(
  save: Save,
  changed: ReadonlySet<PersonField> = new Set(),
): Promise<void> {
  const current = await readInfoForEdit(save.id);
  if (current && isForeignInfo(saveFile(save.id, INFO_FILE), current.text)) {
    await writeInfoFiles(
      save.id,
      mergeIntoNewerInfo(current.info, save, changed),
      save.rawJson,
      current.text,
    );
    return;
  }
  const manifest = infoFilesFromSave(save.files ?? []);
  const { folderIdsForSave } = await import("../core/folder-memberships");
  const folderIds = await folderIdsForSave(save.id);
  await writeInfoFiles(
    save.id,
    infoDocFromSave(save, manifest, folderIds),
    save.rawJson,
    current?.text ?? null,
  );
}

export async function writeSaveFiles(
  id: string,
  save: NewSave,
  files: Array<TxSaveFile> = [],
): Promise<{ written: Array<{ filename: string; buf: Buffer }> }> {
  const dir = await createSaveDirectory(id);

  const decoded = files.map(decodeFile);
  for (const { filename, buf } of decoded) {
    await writeLibraryMedia(join(dir, filename), buf);
  }

  const manifest = mergeWrittenFiles(
    infoFilesFromSave(save.files ?? []),
    decoded,
  );
  const { folderIdsForSave } = await import("../core/folder-memberships");
  const folderIds = await folderIdsForSave(id);
  await writeInfoFiles(
    id,
    infoDocFromSave(save, manifest, folderIds),
    save.rawJson,
    await readFile(join(dir, INFO_FILE), "utf8").catch(() => null),
  );
  return { written: decoded };
}

export async function patchSaveFiles(
  id: string,
  patch: Partial<Save>,
  files: Array<TxSaveFile> = [],
): Promise<boolean> {
  const current = await readInfoForEdit(id);
  if (!current) return false;

  const decoded = files.map(decodeFile);
  for (const { filename, buf } of decoded) {
    await writeLibraryMedia(join(saveDir(id), filename), buf);
  }

  const next = applyPatchToInfo(current.info, patch);
  if (decoded.length > 0) {
    next.files = mergeWrittenFiles(next.files, decoded);
  }

  const rawSource =
    patch.rawJson !== undefined ? patch.rawJson : current.rawSource;
  await writeInfoFiles(id, next, rawSource, current.text);
  return true;
}

export type SaveMetadataRead =
  | { status: "missing" }
  | { status: "corrupt"; error: string }
  | { status: "ok"; metadata: SaveMetadata; text: string };

export async function readSaveMetadata(
  id: string,
  root?: string,
): Promise<SaveMetadataRead> {
  const infoPath = root
    ? join(saveDirIn(root, id), INFO_FILE)
    : saveFile(id, INFO_FILE);
  if (!existsSync(infoPath)) return { status: "missing" };
  try {
    const text = await readFile(infoPath, "utf8");
    const info = StoredInfoDocSchema.parse(JSON.parse(text));
    return {
      status: "ok",
      metadata: metadataFromInfo(id, info, await readSourceDoc(id, root)),
      text,
    };
  } catch (error) {
    log.warn("[pond library] corrupt item metadata", id, error);
    return {
      status: "corrupt",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function readSourceDoc(
  id: string,
  root?: string,
): Promise<RawJson | null> {
  const path = root
    ? join(saveDirIn(root, id), SOURCE_FILE)
    : saveFile(id, SOURCE_FILE);
  if (!existsSync(path)) return null;
  const decoded: unknown = JSON.parse(await readFile(path, "utf8"));
  if (decoded === null) {
    return null;
  }
  return storedAsRawJson(StoredRawJsonSchema.parse(decoded));
}

async function readInfoForEdit(id: string): Promise<{
  info: StoredInfoDoc;
  text: string;
  rawSource: RawJson | null;
} | null> {
  const infoPath = saveFile(id, INFO_FILE);
  if (!existsSync(infoPath)) return null;
  try {
    const text = await readFile(infoPath, "utf8");
    const info = StoredInfoDocSchema.parse(JSON.parse(text));
    return { info, text, rawSource: await readSourceDoc(id) };
  } catch (error) {
    log.warn("[pond library] corrupt info.json", id, error);
    return null;
  }
}

function metadataFromInfo(
  id: string,
  info: StoredInfoDoc,
  rawSource: RawJson | null,
): SaveMetadata {
  const files = info.files;
  const coverFile = files[info.coverIndex] ?? files[0];
  const createdMs = parseTimestamp(info.createdAt);
  const savedMs = parseTimestamp(info.savedAt);
  const deletedMs = parseTimestamp(info.deletedAt);
  return {
    id,
    source: toSource(info.source),
    sourceId: info.sourceId,
    importedFrom: toImportOrigin(info.importedFrom) ?? legacyImportOrigin(info),
    url: info.url,
    name: info.title ?? null,
    annotation: info.notes ?? "",
    tags: info.tags,
    folders: info.folderIds,
    ext: files[0]?.path ? extname(files[0].path).slice(1) || null : null,
    size: coverFile?.size ?? null,
    width: info.width,
    height: info.height,
    btime: createdMs ?? Date.now(),
    mtime: savedMs ?? createdMs ?? Date.now(),
    importedAt: savedMs ?? Date.now(),
    isDeleted: deletedMs !== null,
    deletedAt: deletedMs,
    files,
    pond: {
      schemaVersion: info.schema ?? 3,
      userData: info.userData,
      inbox: info.inbox,
      publishedAt: parseTimestamp(info.publishedAt),
      rawSource,
      description: info.description ?? null,
      author: info.author ?? null,
      notes: info.notes ?? null,
      mediaType: toMediaType(info.mediaType),
      coverIndex: info.coverIndex,
    },
  };
}

function parseTimestamp(value: string | null): number | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export async function setSaveDeleted(
  id: string,
  deletedAt: Date | null,
): Promise<void> {
  await patchSaveFiles(id, { deletedAt });
}

export async function removeSave(id: string): Promise<void> {
  const path = saveDir(id);
  if (existsSync(path)) {
    await rm(path, { recursive: true, force: true });
  }
  const trashPath = join(resolvePaths().trashDir, `${id}.info`);
  if (existsSync(trashPath)) {
    await rm(trashPath, { recursive: true, force: true });
  }
}

export async function listSaveFolderIds(
  savesDir: string,
): Promise<Array<string>> {
  const ids: Array<string> = [];
  for (const entry of await readdir(savesDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isSaveFolderName(entry.name)) continue;
    ids.push(entry.name.slice(0, -".info".length));
  }
  return ids;
}

/** How a Save's record looked to `stat`. `record` is false when only its directory is left. */
export interface SaveRecordStat {
  id: string;
  record: boolean;
  mtimeMs: number;
  ctimeMs: number;
  size: number;
}

export async function statSaveRecord(
  root: string,
  id: string,
): Promise<SaveRecordStat | null> {
  const dir = saveDirIn(root, id);
  try {
    const info = await stat(join(dir, INFO_FILE));
    return {
      id,
      record: true,
      mtimeMs: info.mtimeMs,
      ctimeMs: info.ctimeMs,
      size: info.size,
    };
  } catch (error) {
    if (!isMissing(error)) {
      log.warn("[pond library] scan stat failed", id, error);
      return null;
    }
  }
  /** An item that lost its record still reconciles, so a row can't stay "complete" after its files are gone. */
  try {
    const directory = await stat(dir);
    return {
      id,
      record: false,
      mtimeMs: directory.mtimeMs,
      ctimeMs: directory.ctimeMs,
      size: 0,
    };
  } catch (error) {
    if (!isMissing(error)) {
      log.warn("[pond library] scan stat failed", id, error);
    }
    return null;
  }
}

export async function* scanLibrary(
  root?: string,
): AsyncGenerator<SaveRecordStat> {
  const savesDir = root ? join(root, "items") : resolvePaths().savesDir;
  let ids: Array<string>;
  try {
    ids = await listSaveFolderIds(savesDir);
  } catch {
    return;
  }
  const libraryDir = root ?? resolvePaths().libraryRoot;
  for (const id of ids) {
    const entry = await statSaveRecord(libraryDir, id);
    if (entry) yield entry;
  }
}

function isMissing(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    "code" in cause &&
    (cause.code === "ENOENT" || cause.code === "ENOTDIR")
  );
}

function toSource(value: string): Source {
  return SOURCES.find((source) => source === value) ?? "web";
}

function toMediaType(value: string | null): MediaType | null {
  return MEDIA_TYPES.find((type) => type === value) ?? null;
}
