import { realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import type { SaveFile } from "@pond/schema/db";
import { isAuxiliaryKind } from "@shared/save-file-names";

export interface LibrarySavePath {
  id: string;
  trashed: boolean;
}

function realpath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function insideSaveRoot(path: string, root: string): { id: string } | null {
  const rel = relative(root, path);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  const [saveDirectory] = rel.split(sep);
  if (!saveDirectory?.endsWith(".info")) return null;
  const id = saveDirectory.slice(0, -".info".length);
  if (!/^[A-Za-z0-9]+$/.test(id)) return null;
  return { id };
}

/** Finder paths inside a Save resolve to their owning Save without trusting symlinks or `..` segments. */
export function saveIdFromLibraryPath(
  path: string,
  savesRoot: string,
  trashRoot: string,
): LibrarySavePath | null {
  const resolvedPath = realpath(path);
  const resolvedSaves = realpath(savesRoot);
  const resolvedTrash = realpath(trashRoot);
  if (!resolvedPath || !resolvedSaves || !resolvedTrash) return null;
  const save = insideSaveRoot(resolvedPath, resolvedSaves);
  if (save) return { id: save.id, trashed: false };
  const trashed = insideSaveRoot(resolvedPath, resolvedTrash);
  if (trashed) return { id: trashed.id, trashed: true };
  return null;
}

export function isMarkdownOpenPath(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path);
}

export interface MarkdownDuplicateCandidate {
  id: string;
  files: ReadonlyArray<Pick<SaveFile, "kind" | "path" | "sha256">>;
  createdAt: number;
  updatedAt?: number | null;
}

function isMarkdownDuplicateFile(
  file: Pick<SaveFile, "kind" | "path" | "sha256">,
  hash: string,
): boolean {
  return (
    !isAuxiliaryKind(file.kind) &&
    /\.(?:md|markdown)$/i.test(file.path) &&
    file.sha256 === hash
  );
}

export function markdownDuplicateCandidates<
  T extends MarkdownDuplicateCandidate,
>(candidates: ReadonlyArray<T>, hash: string): Array<T> {
  return candidates.filter((candidate) =>
    candidate.files.some((file) => isMarkdownDuplicateFile(file, hash)),
  );
}

/** Newest activity wins; equal activity picks the older Save, then the stable smaller id. */
export function pickNewestMarkdownDuplicate<
  T extends MarkdownDuplicateCandidate,
>(candidates: ReadonlyArray<T>): T | null {
  return (
    [...candidates].sort((left, right) => {
      const updated =
        (right.updatedAt ?? right.createdAt) -
        (left.updatedAt ?? left.createdAt);
      if (updated !== 0) return updated;
      const created = left.createdAt - right.createdAt;
      if (created !== 0) return created;
      if (left.id === right.id) return 0;
      return left.id < right.id ? -1 : 1;
    })[0] ?? null
  );
}
