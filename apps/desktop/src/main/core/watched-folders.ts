import { randomUUID } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { WatchedFolder } from "@pond/schema/db";
import { LEGACY_WATCHED_FOLDER_ID } from "@pond/schema/db";

type Folders = ReadonlyArray<WatchedFolder>;

export interface WatchedFolderEdit<Result> {
  folders: Folders;
  result: Result;
}

export type PathOverlap = "same" | "inside" | "contains";

/** How `path` sits against `other`: the same folder, inside it, or holding it. */
export function pathOverlap(path: string, other: string): PathOverlap | null {
  const from = resolve(other);
  const to = resolve(path);
  if (from === to) return "same";
  const down = relative(from, to);
  if (!escapes(down)) return "inside";
  const up = relative(to, from);
  if (!escapes(up)) return "contains";
  return null;
}

function escapes(path: string): boolean {
  return path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path);
}

export type WatchedFolderRefusal =
  | { ok: false; reason: "watched" | "inside" | "contains"; id: string }
  | { ok: false; reason: "library" };

/**
 * Why `path` can't be watched: it is the library or around it, or it is,
 * sits inside or holds a folder already watched. Nested folders would each
 * scan the same files.
 */
function refusal(
  folders: Folders,
  path: string,
  options: { library?: string; except?: string },
): WatchedFolderRefusal | null {
  if (options.library && pathOverlap(path, options.library)) {
    return { ok: false, reason: "library" };
  }
  for (const folder of folders) {
    if (folder.id === options.except) continue;
    const overlap = pathOverlap(path, folder.path);
    if (overlap) {
      return {
        ok: false,
        reason: overlap === "same" ? "watched" : overlap,
        id: folder.id,
      };
    }
  }
  return null;
}

export type AddWatchedFolderResult =
  | { ok: true; id: string; path: string }
  | WatchedFolderRefusal;

/** Adds a folder after the others. A path that overlaps one already watched, or the library, changes nothing. */
export function addWatchedFolder(
  folders: Folders,
  path: string,
  options: { library?: string; makeId?: () => string } = {},
): WatchedFolderEdit<AddWatchedFolderResult> {
  const refused = refusal(folders, path, options);
  if (refused) return { folders, result: refused };
  const folder: WatchedFolder = {
    id: (options.makeId ?? randomUUID)(),
    path,
    enabled: true,
    mode: "copy",
    label: null,
  };
  return {
    folders: [...folders, folder],
    result: { ok: true, id: folder.id, path },
  };
}

export type MoveWatchedFolderResult =
  | { ok: true; id: string; path: string }
  | { ok: false; reason: "missing" }
  | WatchedFolderRefusal;

/** Points one folder at a new path and keeps its id, mode and history. A refused path keeps the old one. */
export function moveWatchedFolder(
  folders: Folders,
  id: string,
  path: string,
  options: { library?: string } = {},
): WatchedFolderEdit<MoveWatchedFolderResult> {
  if (!folders.some((folder) => folder.id === id)) {
    return { folders, result: { ok: false, reason: "missing" } };
  }
  const refused = refusal(folders, path, { ...options, except: id });
  if (refused) return { folders, result: refused };
  return {
    folders: folders.map((folder) =>
      folder.id === id ? { ...folder, path, enabled: true } : folder,
    ),
    result: { ok: true, id, path },
  };
}

export type WatchedFolderChange = Partial<
  Pick<WatchedFolder, "enabled" | "mode" | "label">
>;

export function updateWatchedFolder(
  folders: Folders,
  id: string,
  change: WatchedFolderChange,
): WatchedFolderEdit<boolean> {
  if (!folders.some((folder) => folder.id === id)) {
    return { folders, result: false };
  }
  const defined = Object.fromEntries(
    Object.entries(change).filter(([, value]) => value !== undefined),
  );
  return {
    folders: folders.map((folder) =>
      folder.id === id ? { ...folder, ...defined } : folder,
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
