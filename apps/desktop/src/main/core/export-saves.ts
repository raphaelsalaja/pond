import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  folders,
  savedViews,
  saveFolders,
  saves,
  tagGroupMembers,
  tagGroups,
  tags as tagsTable,
} from "@pond/schema/db";
import { isGroup } from "@pond/schema/filters/types";
import type { Query } from "@pond/schema/filters/types";
import { isLockedNote } from "@shared/locked-note";
import { asc, inArray, sql } from "drizzle-orm";
import { getDb } from "../db";
import type { Db } from "../db";
import { saveDir } from "../paths";
import { exportEaglePackage } from "./eagle-package";
import { exportFiles, safeName, sharedFolderPath } from "./export-files";
import type { ExportFolder, ExportItem } from "./export-files";
import { runLibraryTransfer } from "./library-transfers";
import { getPrefs } from "./prefs";

function folderReferences(query: Query): Set<string> {
  const result = new Set<string>();
  for (const rule of query.rules) {
    if (isGroup(rule)) {
      for (const id of folderReferences(rule)) result.add(id);
    } else if (
      rule.field === "folder" &&
      rule.operator !== "empty" &&
      Array.isArray(rule.value)
    ) {
      for (const id of rule.value) result.add(String(id));
    }
  }
  return result;
}

export function selectionViews(
  views: ReadonlyArray<typeof savedViews.$inferSelect>,
  folderIds: ReadonlySet<string>,
) {
  const byId = new Map(views.map((view) => [view.id, view]));
  const included = new Set(
    views.flatMap((view) =>
      view.kind !== "group" &&
      [...folderReferences(view.query)].every((id) => folderIds.has(id))
        ? [view.id]
        : [],
    ),
  );
  for (const id of included) {
    let parent = byId.get(id)?.parentId ?? null;
    const visited = new Set([id]);
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      included.add(parent);
      parent = byId.get(parent)?.parentId ?? null;
    }
  }
  return views.flatMap((view) =>
    included.has(view.id)
      ? [
          {
            id: view.id,
            name: view.name,
            kind: view.kind,
            parent_id: view.parentId,
            question: view.question,
            query: JSON.stringify(view.query),
            sort_key: view.sortKey,
            sort_dir: view.sortDir,
            layout: view.layout,
            sort_order: view.sortOrder,
            created_at: view.createdAt.getTime(),
          },
        ]
      : [],
  );
}

function uniqueIds(ids: ReadonlyArray<string>): Array<string> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) throw new Error("Select Saves to export.");
  return unique;
}

/** One JSON value, since SQLite takes at most 32,766 separate ones and a selection can hold more. */
const idList = (ids: ReadonlyArray<string>) =>
  sql`(select value from json_each(${JSON.stringify(ids)}))`;

/** A locked Note's file opens only in this Library, so exports, packages and copies leave it out. */
function exportableSaves<T extends Parameters<typeof isLockedNote>[0]>(
  found: ReadonlyArray<T>,
  ids: ReadonlyArray<string>,
): Array<T> {
  if (found.length !== ids.length) {
    throw new Error("One of the selected Saves no longer exists.");
  }
  const rows = found.filter((save) => !isLockedNote(save));
  if (rows.length === 0) {
    throw new Error("Locked Notes can't be exported. Remove the lock first.");
  }
  return rows;
}

/** The folders each selected Save is in, and those folders with every folder above them. */
async function selectionFolders(db: Db, ids: ReadonlyArray<string>) {
  const memberships = await db
    .select()
    .from(saveFolders)
    .where(inArray(saveFolders.saveId, idList(ids)))
    .orderBy(asc(saveFolders.saveId), asc(saveFolders.folderId));
  const bySave = new Map<string, Array<string>>();
  for (const { saveId, folderId } of memberships) {
    const folderIds = bySave.get(saveId);
    if (folderIds) folderIds.push(folderId);
    else bySave.set(saveId, [folderId]);
  }
  const allFolders = await db.select().from(folders);
  const included = new Set(
    memberships.map((membership) => membership.folderId),
  );
  const byId = new Map(allFolders.map((folder) => [folder.id, folder]));
  for (const id of included) {
    let parent = byId.get(id)?.parentId;
    const visited = new Set<string>([id]);
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      included.add(parent);
      parent = byId.get(parent)?.parentId;
    }
  }
  return {
    included,
    folders: allFolders.filter((folder) => included.has(folder.id)),
    folderIdsOf: (id: string) => bySave.get(id) ?? [],
  };
}

async function exportSelection(
  ids: ReadonlyArray<string>,
  options: { includeDerived?: boolean } = {},
) {
  const unique = uniqueIds(ids);
  const db = await getDb();
  const rows = exportableSaves(
    await db
      .select()
      .from(saves)
      .where(inArray(saves.id, idList(unique)))
      .orderBy(asc(saves.id)),
    unique,
  );
  const { included, folders, folderIdsOf } = await selectionFolders(db, unique);
  const selectedTags = new Set(
    rows.flatMap((save) => save.tags ?? []).map((name) => name.toLowerCase()),
  );
  const [registry, views, groups, members] = options.includeDerived
    ? await Promise.all([
        db.select().from(tagsTable),
        db.select().from(savedViews),
        db.select().from(tagGroups),
        db.select().from(tagGroupMembers),
      ])
    : [[], [], [], []];
  const selectedRegistry = registry.filter((tag) =>
    selectedTags.has(tag.name.toLowerCase()),
  );
  const selectedTagIds = new Set(selectedRegistry.map((tag) => tag.id));
  const selectedMembers = members.filter((member) =>
    selectedTagIds.has(member.tagId),
  );
  const selectedGroupIds = new Set(
    selectedMembers.map((member) => member.groupId),
  );
  return {
    includeDerived: options.includeDerived,
    organization: options.includeDerived
      ? {
          views: selectionViews(views, included),
          tags: selectedRegistry.map((tag) => ({
            ...tag,
            createdAt: tag.createdAt.getTime(),
            lastUsedAt: tag.lastUsedAt?.getTime() ?? null,
          })),
          groups: groups
            .filter((group) => selectedGroupIds.has(group.id))
            .map((group) => ({
              ...group,
              createdAt: group.createdAt.getTime(),
            })),
          members: selectedMembers,
          folderViews: Object.fromEntries(
            Object.entries((await getPrefs()).folderViews).filter(([id]) =>
              included.has(id),
            ),
          ),
          folderRules: Object.fromEntries(
            Object.entries((await getPrefs()).folderRules).filter(([id]) =>
              included.has(id),
            ),
          ),
        }
      : undefined,
    folders,
    items: rows.map((save) => ({
      save,
      directory: saveDir(save.id),
      folderIds: folderIdsOf(save.id),
    })),
  };
}

async function exportSaves(
  ids: ReadonlyArray<string>,
  directory: string,
  options: { includeDerived?: boolean } = {},
) {
  return exportFiles({
    directory,
    ...(await exportSelection(ids, options)),
  });
}

export function exportSavesToDirectory(
  ids: ReadonlyArray<string>,
  directory: string,
  options: { includeDerived?: boolean } = {},
) {
  return runLibraryTransfer(() => exportSaves(ids, directory, options));
}

const pad = (value: number) => String(value).padStart(2, "0");

function localDate(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Names an export after the folder or Save it holds, e.g. "Geoid (Pond Export 2026-11-22)". */
export async function exportFilesName(
  ids: ReadonlyArray<string>,
  options: { fromFolders?: boolean } = {},
  now = new Date(),
) {
  const unique = uniqueIds(ids);
  const db = await getDb();
  const rows = exportableSaves(
    await db
      .select({ id: saves.id, title: saves.title, files: saves.files })
      .from(saves)
      .where(inArray(saves.id, idList(unique))),
    unique,
  );
  const { folders, folderIdsOf } = await selectionFolders(db, unique);
  const items = rows.map((save) => ({ save, folderIds: folderIdsOf(save.id) }));
  return exportName(items, folders, options, now);
}

/** A single Save names its export unless the export came from a folder; otherwise the shared folder does. */
export function exportName(
  items: ReadonlyArray<{
    save: Pick<ExportItem["save"], "id" | "title">;
    folderIds: ExportItem["folderIds"];
  }>,
  folders: ReadonlyArray<ExportFolder>,
  { fromFolders = false }: { fromFolders?: boolean },
  now: Date,
) {
  const folder = sharedFolderPath(items, folders).at(-1);
  const only = items.length === 1 ? items[0]?.save : null;
  const title = only ? safeName(only.title || only.id) : undefined;
  const subject = fromFolders ? (folder ?? title) : (title ?? folder);
  return subject
    ? `${subject} (Pond Export ${localDate(now)})`
    : `Pond Export ${localDate(now)}`;
}

/** The first of `name`, `name 2`, `name 3`… that doesn't exist in `parent`. */
export async function availableExportPath(
  parent: string,
  name: string,
  extension = "",
) {
  for (let count = 1; ; count += 1) {
    const path = join(
      parent,
      `${count === 1 ? name : `${name} ${count}`}${extension}`,
    );
    if (!(await stat(path).catch(() => null))) return path;
  }
}

export function exportSavesToFolder(
  ids: ReadonlyArray<string>,
  destination: string,
) {
  return runLibraryTransfer(async () => {
    await mkdir(destination, { recursive: true });
    const result = await exportFiles({
      directory: destination,
      startAtSharedFolder: true,
      ...(await exportSelection(ids)),
    });
    return { ...result, path: destination };
  });
}

export function exportSavesToZip(
  ids: ReadonlyArray<string>,
  destination: string,
) {
  return runLibraryTransfer(async () => {
    const staging = await mkdtemp(join(dirname(destination), ".pond-export-"));
    try {
      const folder = join(staging, basename(destination, ".zip"));
      await mkdir(folder);
      const result = await exportFiles({
        directory: folder,
        startAtSharedFolder: true,
        ...(await exportSelection(ids)),
      });
      /** ZIP export is rare, so yazl stays out of the startup graph. */
      const { zipDirectory } = await import("./export-zip");
      await zipDirectory(folder, destination);
      return { exported: result.exported, path: destination };
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  });
}

export function exportSavesToEaglePackage(
  ids: ReadonlyArray<string>,
  destination: string,
) {
  return runLibraryTransfer(async () => {
    const selection = await exportSelection(ids);
    return exportEaglePackage(
      {
        items: selection.items.map((item) => ({ ...item, folderIds: [] })),
        folders: [],
      },
      destination,
    );
  });
}
