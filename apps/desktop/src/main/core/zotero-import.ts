import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { OkResult } from "@shared/query-contracts-shared";
import type { ZoteroImportCounts } from "@shared/saves-import-contracts";
import Database from "better-sqlite3";
import { app } from "electron";
import { z } from "zod";
import { htmlToText } from "../lib/html-text";
import { folderIdsForSave, importFolderTree, setSaveFolders } from "./folders";
import { createManualSave } from "./manual-import";
import type { ManualSaveInput } from "./manual-import";

/** `itemAttachments.linkMode` values, from Zotero's `Zotero.Attachments`. */
const LINK_MODE = {
  importedFile: 0,
  importedUrl: 1,
  linkedFile: 2,
  linkedUrl: 3,
} as const;

/** Zotero writes stored files as `storage:<name>` inside `storage/<attachment key>/`. */
const STORAGE_PREFIX = "storage:";

/** Zotero writes linked files under its Base Directory setting as `attachments:<relative path>`. */
const BASE_PREFIX = "attachments:";

/** Saved web page snapshots duplicate the item's URL, which the Save already keeps. */
const SNAPSHOT_TYPES = new Set(["text/html", "application/xhtml+xml"]);

/** The Zotero settings Pond reads from a profile's `prefs.js`. */
const PREF =
  /^user_pref\("extensions\.zotero\.(dataDir|baseAttachmentPath)", ("(?:[^"\\]|\\.)*")\);$/gm;

type ZoteroAttachment = Omit<z.output<typeof AttachmentRow>, "ownerId">;

interface ZoteroFolder {
  id: string;
  name: string;
  parentId: string | null;
}

interface ZoteroItem {
  sourceId: string;
  dateAdded: Date | undefined;
  fields: Record<string, string>;
  creators: Array<string>;
  tags: Array<string>;
  folderIds: Array<string>;
  notes: Array<string>;
  attachments: Array<ZoteroAttachment>;
}

interface ZoteroLibrary {
  folders: Array<ZoteroFolder>;
  items: Array<ZoteroItem>;
}

export async function importZoteroLibrary(
  dataDir: string,
): Promise<OkResult<ZoteroImportCounts>> {
  if (!existsSync(join(dataDir, "zotero.sqlite"))) {
    return {
      ok: false,
      error:
        "That folder isn't a Zotero data directory. In Zotero, open Settings → Advanced → Files and Folders and choose the folder shown under Data Directory Location.",
    };
  }
  let library: ZoteroLibrary;
  try {
    library = readZoteroLibrary(dataDir);
  } catch {
    return {
      ok: false,
      error:
        "Pond couldn't read that Zotero library. Quit Zotero and try again.",
    };
  }
  const baseDir = await baseAttachmentDir(dataDir);
  const folderIds = await importFolderTree(library.folders, true);

  let imported = 0;
  let skipped = 0;
  let failed = 0;
  let missingFiles = 0;
  for (const item of library.items) {
    const { input, missing } = saveInput(item, dataDir, baseDir);
    missingFiles += missing;
    if (!input) {
      skipped += 1;
      continue;
    }
    const result = await createManualSave(input);
    if (!result.ok) {
      failed += 1;
      continue;
    }
    missingFiles += result.failedFiles?.length ?? 0;
    const folders = item.folderIds.flatMap((id) => folderIds.get(id) ?? []);
    if (!result.skipped) {
      imported += 1;
      if (folders.length > 0) await setSaveFolders(result.id, folders);
      continue;
    }
    skipped += 1;
    /** A run stopped between saving and filing leaves the Save in no Folder; a Save filed since keeps its Folders. */
    if (
      folders.length > 0 &&
      !result.trashed &&
      (await folderIdsForSave(result.id)).length === 0
    ) {
      await setSaveFolders(result.id, folders);
    }
  }
  return { ok: true, imported, skipped, failed, missingFiles };
}

/** One Zotero item as a Save, or null when it has nothing a Save can hold, with the count of its files that couldn't be found. */
function saveInput(item: ZoteroItem, dataDir: string, baseDir: string | null) {
  const filePaths: Array<string> = [];
  let missing = 0;
  let linkedUrl: string | null = null;
  for (const attachment of item.attachments) {
    if (attachment.linkMode === LINK_MODE.linkedUrl) {
      linkedUrl ??= webUrl(attachment.url);
      continue;
    }
    if (
      attachment.linkMode === LINK_MODE.importedUrl &&
      attachment.contentType &&
      SNAPSHOT_TYPES.has(attachment.contentType)
    ) {
      continue;
    }
    const path = attachmentPath(attachment, dataDir, baseDir);
    if (path && existsSync(path)) filePaths.push(path);
    else missing += 1;
  }

  const fields = item.fields;
  const doi = fields.DOI?.trim().replace(
    /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i,
    "",
  );
  const url =
    webUrl(fields.url) ?? (doi ? `https://doi.org/${doi}` : null) ?? linkedUrl;
  const note = item.notes.map(htmlToText).filter(Boolean).join("\n\n");
  const title = fields.title?.trim() || null;
  if (!title && !url && !note && filePaths.length === 0) {
    return { input: null, missing };
  }

  return {
    input: {
      source: "local",
      sourceId: item.sourceId,
      importedFrom: "zotero",
      title,
      url,
      note: note || null,
      author: item.creators.join(", ") || null,
      description: fields.abstractNote?.trim() || null,
      tags: item.tags,
      filePaths,
      savedAt: item.dateAdded,
      createdAt: item.dateAdded,
      publishedAt: zoteroDate(fields.date),
    } satisfies ManualSaveInput,
    missing,
  };
}

function attachmentPath(
  attachment: ZoteroAttachment,
  dataDir: string,
  baseDir: string | null,
): string | null {
  const path = attachment.path;
  if (!path) return null;
  if (
    attachment.linkMode === LINK_MODE.importedFile ||
    attachment.linkMode === LINK_MODE.importedUrl
  ) {
    if (!path.startsWith(STORAGE_PREFIX)) return null;
    return join(
      dataDir,
      "storage",
      attachment.key,
      path.slice(STORAGE_PREFIX.length),
    );
  }
  if (attachment.linkMode !== LINK_MODE.linkedFile) return null;
  if (path.startsWith(BASE_PREFIX)) {
    return baseDir ? join(baseDir, path.slice(BASE_PREFIX.length)) : null;
  }
  /** A path written on another platform, such as `C:\…` read on macOS, isn't absolute here and counts as missing. */
  return isAbsolute(path) ? path : null;
}

function webUrl(value: string | null | undefined): string | null {
  const url = value?.trim();
  if (!url || !URL.canParse(url)) return null;
  const { protocol } = new URL(url);
  return protocol === "http:" || protocol === "https:" ? url : null;
}

/**
 * Zotero stores a parsed date as `YYYY-MM-DD <as typed>`, with `00` for an unknown month or day.
 * @remarks An unknown month or day falls back to the first; an impossible date, such as February 30, gives none.
 */
function zoteroDate(value: string | undefined): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Math.max(Number(match[2]), 1);
  const day = Math.max(Number(match[3]), 1);
  if (year === 0 || month > 12) return undefined;
  /** `Date.UTC` reads years 0–99 as 1900–1999; `setUTCFullYear` doesn't. */
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCDate() === day ? date : undefined;
}

/**
 * Zotero keeps its Base Directory for linked files in the profile's `prefs.js`, outside the data directory.
 * @remarks Uses the profile whose data directory matches; without one, files under the Base Directory count as missing.
 */
async function baseAttachmentDir(dataDir: string): Promise<string | null> {
  const root = zoteroProfilesDir();
  /** A portable or removed Zotero install has no profiles folder. */
  const profiles = await readdir(root).catch(() => []);
  for (const profile of profiles) {
    const prefs = await readFile(join(root, profile, "prefs.js"), "utf8").catch(
      () => "",
    );
    const values = new Map<string, string>(
      [...prefs.matchAll(PREF)].map((match) => [
        match[1] ?? "",
        JSON.parse(match[2] ?? '""'),
      ]),
    );
    const profileDataDir = values.get("dataDir") ?? join(homedir(), "Zotero");
    if (resolve(profileDataDir) === resolve(dataDir)) {
      return values.get("baseAttachmentPath") ?? null;
    }
  }
  return null;
}

function zoteroProfilesDir(): string {
  switch (process.platform) {
    case "darwin":
      return join(app.getPath("appData"), "Zotero", "Profiles");
    case "win32":
      return join(app.getPath("appData"), "Zotero", "Zotero", "Profiles");
    default:
      return join(homedir(), ".zotero", "zotero");
  }
}

/**
 * Zotero keeps `zotero.sqlite` in WAL mode while it runs.
 * @remarks One read transaction sees a single snapshot, even when Zotero checkpoints its WAL mid-read.
 */
function readZoteroLibrary(dataDir: string): ZoteroLibrary {
  const db = new Database(join(dataDir, "zotero.sqlite"), {
    readonly: true,
    fileMustExist: true,
  });
  try {
    return db.transaction(() => queryZoteroLibrary(db))();
  } finally {
    db.close();
  }
}

const id = z.number().int();
const text = z.string();
const optionalText = z.string().nullable();

const GroupRow = z.object({ id, libraryId: id, name: text });
const CollectionRow = z.object({
  id,
  libraryId: id,
  name: text,
  parentId: id.nullable(),
});
const ItemRow = z.object({
  id,
  libraryId: id,
  key: text,
  type: text,
  /** Zotero stores `dateAdded` as UTC `YYYY-MM-DD HH:MM:SS`. */
  dateAdded: text.transform((value) => {
    const time = Date.parse(`${value.replace(" ", "T")}Z`);
    return Number.isNaN(time) ? undefined : new Date(time);
  }),
  parentId: id.nullable(),
});
/** `itemDataValues.value` has no declared type, so numbers such as page counts arrive as numbers. */
const FieldRow = z.object({
  id,
  name: text,
  value: z.union([text, z.number()]).transform(String),
});
const CreatorRow = z.object({
  id,
  firstName: optionalText,
  lastName: optionalText,
  fieldMode: id.nullable(),
});
const TagRow = z.object({ id, name: text });
const MembershipRow = z.object({ id, collectionId: id });
const NoteRow = z.object({ ownerId: id, note: optionalText });
const AttachmentRow = z.object({
  ownerId: id,
  key: text,
  linkMode: id.nullable(),
  contentType: optionalText,
  path: optionalText,
  url: optionalText,
});

function rows<T extends z.ZodType>(
  db: Database.Database,
  schema: T,
  sql: string,
): Array<z.output<T>> {
  return z.array(schema).parse(db.prepare(sql).all());
}

/**
 * Everything in Zotero's own and group libraries that isn't in its Trash; feeds are left out.
 * @remarks A group's local `libraryID` differs between computers, so Saves and Folders key groups by their `groupID`.
 */
function queryZoteroLibrary(db: Database.Database): ZoteroLibrary {
  const live = `
    i.itemID NOT IN (SELECT itemID FROM deletedItems)
    AND i.libraryID IN (SELECT libraryID FROM libraries WHERE type != 'feed')`;

  /** Each group gets a top-level Folder, so its collections stay apart from My Library's. */
  const groups = new Map(
    rows(
      db,
      GroupRow,
      `SELECT libraryID AS libraryId, groupID AS id, name FROM groups`,
    ).map((group) => [
      group.libraryId,
      { id: `group:${group.id}`, name: group.name, parentId: null },
    ]),
  );
  const usedGroups = new Set<number>();
  const groupFolder = (libraryId: number): string | null => {
    const group = groups.get(libraryId);
    if (!group) return null;
    usedGroups.add(libraryId);
    return group.id;
  };

  const collections = rows(
    db,
    CollectionRow,
    `SELECT c.collectionID AS id, c.libraryID AS libraryId, c.collectionName AS name,
            c.parentCollectionID AS parentId
     FROM collections c
     JOIN libraries l ON l.libraryID = c.libraryID
     WHERE l.type != 'feed'
       AND c.collectionID NOT IN (SELECT collectionID FROM deletedCollections)`,
  );
  const collectionIds = new Set(collections.map((collection) => collection.id));
  const folders: Array<ZoteroFolder> = collections.map((collection) => ({
    id: String(collection.id),
    name: collection.name,
    /** A collection under a trashed parent moves to the top of its library. */
    parentId:
      collection.parentId !== null && collectionIds.has(collection.parentId)
        ? String(collection.parentId)
        : groupFolder(collection.libraryId),
  }));

  const items = new Map<number, ZoteroItem & { libraryId: number }>();
  const itemRows = rows(
    db,
    ItemRow,
    `SELECT i.itemID AS id, i.libraryID AS libraryId, i.key, t.typeName AS type, i.dateAdded,
            COALESCE(n.parentItemID, a.parentItemID) AS parentId
     FROM items i
     JOIN itemTypesCombined t ON t.itemTypeID = i.itemTypeID
     LEFT JOIN itemNotes n ON n.itemID = i.itemID
     LEFT JOIN itemAttachments a ON a.itemID = i.itemID
     WHERE ${live}
     ORDER BY i.dateAdded, i.itemID`,
  );
  for (const row of itemRows) {
    /** Child notes and files join their parent's Save; a standalone note or file becomes its own. Annotations stay in Zotero. */
    if (row.parentId !== null || row.type === "annotation") continue;
    const group = groups.get(row.libraryId);
    items.set(row.id, {
      libraryId: row.libraryId,
      sourceId: `zotero:${group ? group.id : "user"}:${row.key}`,
      dateAdded: row.dateAdded,
      fields: {},
      creators: [],
      tags: [],
      folderIds: [],
      notes: [],
      attachments: [],
    });
  }

  /** Fields such as `caseName` or `nameOfAct` stand in for `title` on some item types. */
  for (const row of rows(
    db,
    FieldRow,
    `SELECT d.itemID AS id, COALESCE(base.fieldName, f.fieldName) AS name, v.value
     FROM itemData d
     JOIN fieldsCombined f ON f.fieldID = d.fieldID
     JOIN itemDataValues v ON v.valueID = d.valueID
     JOIN items i ON i.itemID = d.itemID
     LEFT JOIN baseFieldMappingsCombined m
       ON m.itemTypeID = i.itemTypeID AND m.fieldID = d.fieldID
     LEFT JOIN fieldsCombined base ON base.fieldID = m.baseFieldID
     WHERE ${live}`,
  )) {
    const item = items.get(row.id);
    if (item) item.fields[row.name] = row.value;
  }

  for (const row of rows(
    db,
    CreatorRow,
    `SELECT ic.itemID AS id, c.firstName, c.lastName, c.fieldMode
     FROM itemCreators ic
     JOIN creators c ON c.creatorID = ic.creatorID
     ORDER BY ic.itemID, ic.orderIndex`,
  )) {
    /** Field mode 1 keeps a single-field name, such as an organisation, in `lastName`. */
    const name =
      row.fieldMode === 1
        ? row.lastName
        : [row.firstName, row.lastName].filter(Boolean).join(" ");
    if (name?.trim()) items.get(row.id)?.creators.push(name.trim());
  }

  for (const row of rows(
    db,
    TagRow,
    `SELECT it.itemID AS id, t.name FROM itemTags it JOIN tags t ON t.tagID = it.tagID`,
  )) {
    items.get(row.id)?.tags.push(row.name);
  }

  for (const row of rows(
    db,
    MembershipRow,
    `SELECT itemID AS id, collectionID AS collectionId FROM collectionItems`,
  )) {
    if (collectionIds.has(row.collectionId)) {
      items.get(row.id)?.folderIds.push(String(row.collectionId));
    }
  }

  /** A note on a file belongs to the file's parent item, or to the file itself when it stands alone. */
  for (const row of rows(
    db,
    NoteRow,
    `SELECT CASE WHEN a.itemID IS NULL THEN COALESCE(n.parentItemID, n.itemID)
                 ELSE COALESCE(a.parentItemID, a.itemID) END AS ownerId,
            n.note
     FROM itemNotes n
     JOIN items i ON i.itemID = n.itemID
     LEFT JOIN itemAttachments a ON a.itemID = n.itemID
     WHERE ${live}
     ORDER BY i.dateAdded, i.itemID`,
  )) {
    if (row.note) items.get(row.ownerId)?.notes.push(row.note);
  }

  for (const { ownerId, ...attachment } of rows(
    db,
    AttachmentRow,
    `SELECT COALESCE(a.parentItemID, a.itemID) AS ownerId, i.key, a.linkMode, a.contentType, a.path,
            (SELECT v.value FROM itemData d
               JOIN fieldsCombined f ON f.fieldID = d.fieldID AND f.fieldName = 'url'
               JOIN itemDataValues v ON v.valueID = d.valueID
             WHERE d.itemID = a.itemID) AS url
     FROM itemAttachments a
     JOIN items i ON i.itemID = a.itemID
     WHERE ${live}
     ORDER BY i.dateAdded, i.itemID`,
  )) {
    items.get(ownerId)?.attachments.push(attachment);
  }

  /** A group item outside any collection files under its group's Folder. */
  for (const item of items.values()) {
    if (item.folderIds.length > 0) continue;
    const folder = groupFolder(item.libraryId);
    if (folder) item.folderIds.push(folder);
  }

  const groupFolders = [...usedGroups].flatMap((libraryId) => {
    const group = groups.get(libraryId);
    return group ? [group] : [];
  });
  return { folders: [...groupFolders, ...folders], items: [...items.values()] };
}
