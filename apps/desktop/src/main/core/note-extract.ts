import { resolve, sep } from "node:path";
import type { Save } from "@pond/schema/db";
import {
  classifyLibraryFile,
  libraryFilename,
  storageKindForFormat,
} from "@shared/file-format";
import { isLockedNote } from "@shared/locked-note";
import type { QueryResult } from "@shared/query-contracts";
import { isAuxiliaryKind } from "@shared/save-file-names";
import type {
  NoteAppendInput,
  NoteExtractInput,
} from "@shared/saves-mutation-contracts";
import log from "electron-log/main.js";
import mime from "mime-types";
import { sha256Hex } from "../lib/sha256";
import { saveDir } from "../paths";
import { executeBatch } from "./executor";
import { createManualSave } from "./manual-import";
import { appendNote, captureNoteFile, writeNote } from "./note-file";
import { persistSave } from "./persist-save";
import { readSave } from "./pipeline/workers/apply";
import type { WriteFileArgs } from "./pipeline/workers/apply";
import { readLibraryMedia } from "./storage/library-media-storage";

const FAILED = "Couldn't make the new Note. Nothing was moved.";
const APPEND_FAILED = "Couldn't add to that Note. Nothing was moved.";
const LOCKED_SOURCE = "Blocks can't be moved out of a locked Note.";

export interface SourceAsset {
  path: string;
  bytes: Buffer;
}

/** The steps that make the target Note, apart so a test can fail one. */
export interface ExtractSteps {
  create(): Promise<string | null>;
  write(id: string, markdown: string): Promise<boolean>;
  discard(id: string): Promise<void>;
}

export const extractSteps: ExtractSteps = {
  async create() {
    /** The same untitled text Save New Note makes. */
    const result = await createManualSave({
      title: null,
      note: null,
      mediaType: "text",
      inboxChannel: "captures",
    });
    return result.ok ? result.id : null;
  },
  async write(id, markdown) {
    return (await writeNote(id, { kind: "body", markdown })).ok;
  },
  async discard(id) {
    const row = await readSave(id);
    if (!row) return;
    await executeBatch([
      {
        kind: "purge",
        model: "save",
        id,
        before: row,
        meta: { actor: "system", actorReason: "note-extract:rollback" },
      },
    ]);
  },
};

/** A path inside the Note's own folder, never one that climbs out of it. */
function insideSave(id: string, path: string): string | null {
  const dir = resolve(saveDir(id));
  const full = resolve(dir, path);
  return full.startsWith(`${dir}${sep}`) ? full : null;
}

/** Reads the files these Note-relative paths name, never one outside the Note's folder. */
export async function readAssets(
  source: Save,
  paths: ReadonlyArray<string>,
): Promise<Array<SourceAsset> | { error: string }> {
  const assets: Array<SourceAsset> = [];
  for (const path of new Set(paths)) {
    const full = insideSave(source.id, path);
    const bytes = full ? await readLibraryMedia(full).catch(() => null) : null;
    if (!bytes) {
      return {
        error: `Pond couldn't read ${libraryFilename(path)}. Nothing was moved.`,
      };
    }
    assets.push({ path, bytes });
  }
  return assets;
}

/** Copies each file into the target Note's folder and says where each one landed. */
async function copyAssets(
  id: string,
  assets: ReadonlyArray<SourceAsset>,
  target?: Save,
): Promise<Map<string, string>> {
  const landed = new Map<string, string>();
  if (assets.length === 0) return landed;
  const held = new Map(
    (target?.files ?? [])
      .filter((file) => !isAuxiliaryKind(file.kind))
      .map((file) => [file.sha256, file.path] as const),
  );
  const copying: Array<SourceAsset> = [];
  const newFiles: Array<WriteFileArgs> = [];
  for (const asset of assets) {
    const existing = held.get(sha256Hex(asset.bytes));
    if (existing) {
      landed.set(asset.path, existing);
      continue;
    }
    const filename = libraryFilename(asset.path);
    const format = classifyLibraryFile(filename, mime.lookup(filename) || null);
    copying.push(asset);
    newFiles.push({
      kind: storageKindForFormat(format),
      filename,
      bytes: asset.bytes,
      mimeType: format.mimeType,
    });
  }
  if (newFiles.length === 0) return landed;
  const before = new Set(
    (target?.files ?? (await readSave(id))?.files ?? []).map(
      (file) => file.path,
    ),
  );
  const updated = await persistSave(
    id,
    {},
    { actorReason: "note:extract-files", newFiles },
  );
  const written = updated?.files.filter((file) => !before.has(file.path));
  if (!written || written.length !== copying.length) {
    throw new Error("The Note's files weren't all written.");
  }
  copying.forEach((asset, index) => {
    const file = written[index];
    if (file) landed.set(asset.path, file.path);
  });
  return landed;
}

/** Puts each file's link back, pointing where its copy landed when that moved. */
function linkAssets(
  input: NoteExtractInput,
  landed: ReadonlyMap<string, string>,
): string {
  let markdown = input.markdown;
  for (const asset of input.assets) {
    const path = landed.get(asset.path) ?? asset.path;
    const href = path === asset.path ? asset.href : encodeURI(path);
    markdown = markdown.replaceAll(asset.token, href);
  }
  return markdown;
}

async function discard(run: ExtractSteps, id: string): Promise<void> {
  await run.discard(id).catch((cause: unknown) => {
    log.warn("[pond note] couldn't remove the unfinished Note", cause);
  });
}

/**
 * Makes a new untitled Note from blocks taken out of another: copies the
 * files they link to into the new Note's folder, then writes its `note.md`.
 * The source keeps its own files and is never edited here. Its file is kept
 * as a version first, since the blocks leave it next. Success means the new
 * Note is whole; any failure purges it, so the source is safe to leave alone.
 */
export async function extractNote(
  input: NoteExtractInput,
  run: ExtractSteps = extractSteps,
): Promise<QueryResult<"saves.extractNote">> {
  const source = await readSave(input.sourceId);
  if (!source || source.deletedAt || source.source !== "local") {
    return { ok: false, error: "This Note can't be changed." };
  }
  /** A new Note is plain Markdown, so blocks never leave a locked Note for one. */
  if (isLockedNote(source)) return { ok: false, error: LOCKED_SOURCE };
  const assets = await readAssets(
    source,
    input.assets.map((asset) => asset.path),
  );
  if ("error" in assets) return { ok: false, error: assets.error };
  try {
    await captureNoteFile(source.id);
  } catch (cause) {
    log.warn("[pond note] couldn't keep a version before extracting", cause);
    return { ok: false, error: FAILED };
  }
  const id = await run.create().catch(() => null);
  if (!id) return { ok: false, error: FAILED };
  try {
    const landed = await copyAssets(id, assets);
    if (!(await run.write(id, linkAssets(input, landed)))) {
      throw new Error("The new Note's file wasn't written.");
    }
  } catch (cause) {
    log.warn("[pond note] couldn't make the extracted Note", cause);
    await discard(run, id);
    return { ok: false, error: FAILED };
  }
  return { ok: true, id };
}

/**
 * Adds blocks taken out of one Note to the end of another. The source file is
 * kept as a version first, since the blocks leave it next, and linked files
 * are copied into the target unless it already holds the same bytes.
 */
export async function appendToNote(
  input: NoteAppendInput,
): Promise<QueryResult<"saves.appendNote">> {
  const source = await readSave(input.sourceId);
  if (
    !source ||
    source.deletedAt ||
    source.source !== "local" ||
    input.targetId === input.sourceId
  ) {
    return { ok: false, error: "This Note can't be changed." };
  }
  if (isLockedNote(source)) return { ok: false, error: LOCKED_SOURCE };
  const target = await readSave(input.targetId);
  if (target && isLockedNote(target)) {
    return {
      ok: false,
      error: "Locked Notes can't take blocks from other Notes.",
    };
  }
  const assets = await readAssets(
    source,
    input.assets.map((asset) => asset.path),
  );
  if ("error" in assets) return { ok: false, error: assets.error };
  try {
    await captureNoteFile(source.id);
  } catch (cause) {
    log.warn("[pond note] couldn't keep a version before appending", cause);
    return { ok: false, error: APPEND_FAILED };
  }
  try {
    const result = await appendNote(input.targetId, async (target) =>
      linkAssets(input, await copyAssets(target.id, assets, target)),
    );
    if (!result.ok) throw new Error(result.error);
    return { ok: true, revision: result.revision };
  } catch (cause) {
    log.warn("[pond note] couldn't add to the Note", cause);
    return { ok: false, error: APPEND_FAILED };
  }
}
