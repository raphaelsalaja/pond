import { readdir, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { ImportOrigin } from "@pond/schema/import-origin";
import type {
  ManualSaveResult,
  SavesImportFilesResult,
} from "@shared/saves-import-contracts";
import pLimit from "p-limit";
import {
  createFolder,
  folderIdsForSave,
  restoreSaveIntoFolders,
  setSaveFolders,
} from "./folders";
import { runLibraryTransfer } from "./library-transfers";
import { createManualSave } from "./manual-import";

interface FileImportRuntime {
  createFolder(input: {
    name: string;
    parentId: string | null;
  }): Promise<{ id: string }>;
  importFile(input: {
    filePaths: Array<string>;
    tags: Array<string>;
    importedFrom: ImportOrigin;
  }): Promise<ManualSaveResult>;
  folderIdsForSave(id: string): Promise<Array<string>>;
  assignFolders(id: string, folderIds: Array<string>): Promise<{ ok: boolean }>;
  restoreIntoFolders(
    id: string,
    folderIds: Array<string> | null,
  ): Promise<{ ok: boolean }>;
}

/** Each file waits mostly on its thumbnail, so a few can be drawn side by side. */
export const FILES_AT_ONCE = 4;

const runtime: FileImportRuntime = {
  createFolder,
  importFile: createManualSave,
  folderIdsForSave,
  assignFolders: setSaveFolders,
  restoreIntoFolders: (id, folderIds) =>
    restoreSaveIntoFolders(id, folderIds, "user:import-restore"),
};

async function importPaths(
  input: {
    paths: ReadonlyArray<string>;
    tags?: Array<string>;
    folderIds?: Array<string>;
    useExisting?: Readonly<Record<string, string>>;
    /** Paths whose existing Save is in Trash, so using it restores it. */
    restore?: ReadonlySet<string>;
    origin?: ImportOrigin;
  },
  dependencies: FileImportRuntime = runtime,
): Promise<SavesImportFilesResult> {
  const visited = new Set<string>();
  const limit = pLimit(FILES_AT_ONCE);
  /** One entry per file or folder in the order they were given: a Save ID, or `null` where it failed. */
  const outcomes: Array<{ path: string; id: Promise<string | null> }> = [];
  const tags = input.tags ?? [];
  const folderIds = input.folderIds ?? [];

  async function importOne(
    path: string,
    parentId: string | null,
  ): Promise<string> {
    const assigned = [
      ...new Set([...folderIds, ...(parentId ? [parentId] : [])]),
    ];
    const absolute = resolve(path);
    const existingId = input.useExisting?.[absolute];
    if (existingId && input.restore?.has(absolute)) {
      const folders =
        assigned.length > 0
          ? [
              ...new Set([
                ...(await dependencies.folderIdsForSave(existingId)),
                ...assigned,
              ]),
            ]
          : null;
      const result = await dependencies.restoreIntoFolders(existingId, folders);
      if (!result.ok) throw new Error("Existing file could not be restored.");
      return existingId;
    }
    if (existingId) {
      if (assigned.length > 0) {
        const current = await dependencies.folderIdsForSave(existingId);
        const result = await dependencies.assignFolders(existingId, [
          ...new Set([...current, ...assigned]),
        ]);
        if (!result.ok) {
          throw new Error("Existing file folders could not be assigned.");
        }
      }
      return existingId;
    }
    const imported = await dependencies.importFile({
      filePaths: [path],
      tags,
      importedFrom: input.origin ?? "files",
    });
    if (!imported.ok) throw new Error(imported.error);
    if (assigned.length > 0) {
      const result = await dependencies.assignFolders(imported.id, assigned);
      if (!result.ok) {
        throw new Error("Imported file folders could not be assigned.");
      }
    }
    return imported.id;
  }

  async function visit(path: string, parentId: string | null) {
    const absolute = resolve(path);
    if (visited.has(absolute) || basename(path).startsWith(".")) return;
    visited.add(absolute);
    try {
      const details = await stat(path);
      if (details.isDirectory()) {
        const folder = await dependencies.createFolder({
          name: basename(path),
          parentId,
        });
        const entries = await readdir(path, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory() || entry.isFile()) {
            await visit(join(path, entry.name), folder.id);
          }
        }
      } else if (details.isFile() && details.size > 0) {
        outcomes.push({
          path,
          id: limit(() => importOne(path, parentId)).catch(() => null),
        });
      }
    } catch {
      outcomes.push({ path, id: Promise.resolve(null) });
    }
  }

  for (const path of input.paths) await visit(path, folderIds[0] ?? null);
  const ids: Array<string> = [];
  const failedPaths: Array<string> = [];
  for (const { path, id } of outcomes) {
    const saved = await id;
    if (saved === null) failedPaths.push(path);
    else ids.push(saved);
  }
  if (ids.length === 0) return { ok: false, failedPaths, error: "no_files" };
  return { ok: true, ids: [...new Set(ids)], failedPaths };
}

export function importFiles(
  input: {
    paths: ReadonlyArray<string>;
    tags?: Array<string>;
    folderIds?: Array<string>;
    useExisting?: Readonly<Record<string, string>>;
    /** Paths whose existing Save is in Trash, so using it restores it. */
    restore?: ReadonlySet<string>;
    origin?: ImportOrigin;
  },
  dependencies: FileImportRuntime = runtime,
) {
  return runLibraryTransfer(() => importPaths(input, dependencies));
}
