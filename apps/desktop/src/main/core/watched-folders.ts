import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { WatchedFolder } from "@pond/schema/db";
import { LEGACY_WATCHED_FOLDER_ID } from "@pond/schema/db";

type Folders = ReadonlyArray<WatchedFolder>;

export interface WatchedFolderEdit<Result> {
  folders: Folders;
  result: Result;
}

function samePath(a: string, b: string): boolean {
  return resolve(a) === resolve(b);
}

function findWatchedFolder(
  folders: Folders,
  path: string,
): WatchedFolder | undefined {
  return folders.find((folder) => samePath(folder.path, path));
}

export type AddWatchedFolderResult =
  | { ok: true; id: string; path: string }
  | { ok: false; reason: "watched"; id: string };

/** Adds a folder after the others. A path already watched changes nothing. */
export function addWatchedFolder(
  folders: Folders,
  path: string,
  makeId: () => string = randomUUID,
): WatchedFolderEdit<AddWatchedFolderResult> {
  const existing = findWatchedFolder(folders, path);
  if (existing) {
    return {
      folders,
      result: { ok: false, reason: "watched", id: existing.id },
    };
  }
  const folder: WatchedFolder = {
    id: makeId(),
    path,
    enabled: true,
    mode: "copy",
  };
  return {
    folders: [...folders, folder],
    result: { ok: true, id: folder.id, path },
  };
}

export type MoveWatchedFolderResult =
  | { ok: true; id: string; path: string }
  | { ok: false; reason: "missing" }
  | { ok: false; reason: "watched"; id: string };

/** Points one folder at a new path and keeps its id, mode and history. */
export function moveWatchedFolder(
  folders: Folders,
  id: string,
  path: string,
): WatchedFolderEdit<MoveWatchedFolderResult> {
  if (!folders.some((folder) => folder.id === id)) {
    return { folders, result: { ok: false, reason: "missing" } };
  }
  const existing = findWatchedFolder(folders, path);
  if (existing && existing.id !== id) {
    return {
      folders,
      result: { ok: false, reason: "watched", id: existing.id },
    };
  }
  return {
    folders: folders.map((folder) =>
      folder.id === id ? { ...folder, path, enabled: true } : folder,
    ),
    result: { ok: true, id, path },
  };
}

export type WatchedFolderChange = Partial<
  Pick<WatchedFolder, "enabled" | "mode">
>;

export function updateWatchedFolder(
  folders: Folders,
  id: string,
  change: WatchedFolderChange,
): WatchedFolderEdit<boolean> {
  if (!folders.some((folder) => folder.id === id)) {
    return { folders, result: false };
  }
  return {
    folders: folders.map((folder) =>
      folder.id === id ? { ...folder, ...change } : folder,
    ),
    result: true,
  };
}

export function removeWatchedFolder(
  folders: Folders,
  id: string,
): WatchedFolderEdit<boolean> {
  const next = folders.filter((folder) => folder.id !== id);
  return next.length === folders.length
    ? { folders, result: false }
    : { folders: next, result: true };
}

/** Import log entries written before Pond watched several folders belong to the one folder there was. */
export function entryFolderId(entry: { folderId?: string }): string {
  return entry.folderId ?? LEGACY_WATCHED_FOLDER_ID;
}
