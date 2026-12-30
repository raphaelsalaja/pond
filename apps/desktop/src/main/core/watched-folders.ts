import { randomUUID } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { RemoteFolder, WatchedFolder } from "@pond/schema/db";
import { LEGACY_WATCHED_FOLDER_ID } from "@pond/schema/db";
import { remoteFolderKey } from "@shared/remote-folder-link";
import type { RemoteFolderLink } from "@shared/remote-folder-link";

type Folders = ReadonlyArray<WatchedFolder>;

export interface WatchedFolderEdit<Result> {
  folders: Folders;
  result: Result;
}

/** The Library a folder belongs to, or null for one saved before folders had an owner. */
function ownerOf(folder: WatchedFolder): string | null {
  return folder.libraryId ?? null;
}

/**
 * The folders of one Library, out of every folder this computer watches. With no Library
 * (`null`), the folders that have no owner yet.
 */
export function libraryFolders(
  all: Folders,
  libraryId: string | null,
): Array<WatchedFolder> {
  return all.filter((folder) => ownerOf(folder) === libraryId);
}

/**
 * Puts one Library's folders back among the others', each marked as that Library's.
 * Another Library's folders, and those still without an owner, stay as they were.
 */
export function withLibraryFolders(
  all: Folders,
  libraryId: string | null,
  mine: Folders,
): Array<WatchedFolder> {
  const others = all.filter((folder) => ownerOf(folder) !== libraryId);
  return [
    ...others,
    ...mine.map((folder) =>
      libraryId === null ? folder : { ...folder, libraryId },
    ),
  ];
}

/** Gives the folders named in `ids` that have no owner yet to a Library. */
export function claimFolders(
  all: Folders,
  libraryId: string,
  ids: ReadonlySet<string>,
): Array<WatchedFolder> {
  return all.map((folder) =>
    ownerOf(folder) === null && ids.has(folder.id)
      ? { ...folder, libraryId }
      : folder,
  );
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
    /** A folder from a link has no place on disk to overlap. */
    if (folder.id === options.except || folder.remote) continue;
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

export type AddRemoteFolderResult =
  | { ok: true; id: string; path: string }
  | { ok: false; reason: "watched"; id: string };

/** Adds an album or folder from its link. One already watched changes nothing. */
export function addRemoteFolder(
  folders: Folders,
  link: RemoteFolderLink,
  name: string | null,
  options: { makeId?: () => string } = {},
): WatchedFolderEdit<AddRemoteFolderResult> {
  const key = remoteFolderKey(link.target);
  const existing = folders.find(
    (folder) => folder.remote && remoteFolderKey(folder.remote) === key,
  );
  if (existing) {
    return {
      folders,
      result: { ok: false, reason: "watched", id: existing.id },
    };
  }
  const folder: WatchedFolder = {
    id: (options.makeId ?? randomUUID)(),
    path: link.url,
    enabled: true,
    mode: "copy",
    label: null,
    remote: { ...link.target, name },
  };
  return {
    folders: [...folders, folder],
    result: { ok: true, id: folder.id, path: folder.path },
  };
}

/** Keeps the name an album or folder was last read with. */
export function nameRemoteFolder(
  folders: Folders,
  id: string,
  name: string | null,
): WatchedFolderEdit<boolean> {
  const folder = folders.find((item) => item.id === id);
  if (!folder?.remote || !name || folder.remote.name === name) {
    return { folders, result: false };
  }
  const remote: RemoteFolder = { ...folder.remote, name };
  return {
    folders: folders.map((item) =>
      item.id === id ? { ...item, remote } : item,
    ),
    result: true,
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
  const current = folders.find((folder) => folder.id === id);
  /** A folder from a link stays that link: there is no folder on disk to change. */
  if (!current || current.remote) {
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
