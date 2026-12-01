import { access, copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { OkFailure, OkResult } from "@shared/query-contracts-shared";
import type { SavesImportCounts } from "@shared/saves-contracts-shared";
import type { ManualSaveResult } from "@shared/saves-import-contracts";
import Database from "better-sqlite3";
import { z } from "zod";
import { htmlToText } from "../lib/html-text";
import { importFolderTree, setSaveFolders } from "./folders";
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

/** Saved web page snapshots duplicate the item's URL, which the Save already keeps. */
const SNAPSHOT_TYPES = new Set(["text/html", "application/xhtml+xml"]);

type ZoteroCollection = z.output<typeof CollectionRow>;

type ZoteroAttachment = Omit<z.output<typeof AttachmentRow>, "ownerId">;

export interface ZoteroItem {
  libraryId: number;
  key: string;
  dateAdded: string;
  fields: Record<string, string>;
  creators: Array<string>;
  tags: Array<string>;
  collectionIds: Array<number>;
  notes: Array<string>;
  attachments: Array<ZoteroAttachment>;
}

export interface ZoteroLibrary {
  collections: Array<ZoteroCollection>;
  items: Array<ZoteroItem>;
}

export type ZoteroImportResult = OkResult<
  SavesImportCounts & { failed: number }
>;

export interface ZoteroImportDependencies {
  readLibrary: (dataDir: string) => Promise<ZoteroLibrary>;
  fileExists: (path: string) => Promise<boolean>;
  createSave: (input: ManualSaveInput) => Promise<ManualSaveResult>;
  importFolders: typeof importFolderTree;
  setFolders: (saveId: string, folderIds: Array<string>) => Promise<void>;
}

const defaultDependencies: ZoteroImportDependencies = {
  readLibrary: readZoteroLibrary,
  fileExists: async (path) =>
    access(path).then(
      () => true,
      () => false,
    ),
  createSave: createManualSave,
  importFolders: importFolderTree,
  setFolders: async (saveId, folderIds) => {
    await setSaveFolders(saveId, folderIds);
  },
};

function failure(error: string): OkFailure {
  return { ok: false, error };
}

export async function importZoteroLibrary(
  dataDir: string,
  dependencies: ZoteroImportDependencies = defaultDependencies,
): Promise<ZoteroImportResult> {
  const database = join(dataDir, "zotero.sqlite");
  if (!(await dependencies.fileExists(database))) {
    return failure(
      "That folder isn't a Zotero data directory. In Zotero, open Settings → Advanced → Files and Folders and choose the folder shown under Data Directory Location.",
    );
  }
  let library: ZoteroLibrary;
  try {
    library = await dependencies.readLibrary(dataDir);
  } catch {
    return failure(
      "Pond couldn't read that Zotero library. Quit Zotero and try again.",
    );
  }

  const folderIds = await dependencies.importFolders(
    library.collections.map((collection) => ({
      id: String(collection.id),
      name: collection.name,
      parentId:
        collection.parentId === null ? null : String(collection.parentId),
    })),
    true,
  );

  let imported = 0;
  let skipped = 0;
  let failed = 0;
  for (const item of library.items) {
    const input = await saveInput(item, dataDir, dependencies.fileExists);
    if (!input) {
      skipped += 1;
      continue;
    }
    const result = await dependencies.createSave(input);
    if (!result.ok) {
      failed += 1;
      continue;
    }
    if (result.skipped) {
      skipped += 1;
      continue;
    }
    imported += 1;
    const folders = item.collectionIds.flatMap(
      (id) => folderIds.get(String(id)) ?? [],
    );
    if (folders.length > 0) await dependencies.setFolders(result.id, folders);
  }
  return { ok: true, imported, skipped, failed };
}

/** One Zotero item as a Save, or null when it has nothing a Save can hold. */
async function saveInput(
  item: ZoteroItem,
  dataDir: string,
  fileExists: (path: string) => Promise<boolean>,
): Promise<ManualSaveInput | null> {
  const filePaths: Array<string> = [];
  let linkedUrl: string | null = null;
  for (const attachment of item.attachments) {
    if (attachment.linkMode === LINK_MODE.linkedUrl) {
      linkedUrl ??= webUrl(attachment.url);
      continue;
    }
    if (attachment.contentType && SNAPSHOT_TYPES.has(attachment.contentType)) {
      continue;
    }
    const path = attachmentPath(attachment, dataDir);
    if (path && (await fileExists(path))) filePaths.push(path);
  }

  const fields = item.fields;
  const doi = fields.DOI?.trim();
  const url =
    webUrl(fields.url) ??
    (doi
      ? `https://doi.org/${doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")}`
      : null) ??
    linkedUrl;
  const note = item.notes.map(htmlToText).filter(Boolean).join("\n\n");
  const title = fields.title?.trim() || null;
  if (!title && !url && !note && filePaths.length === 0) return null;

  const added = zoteroTimestamp(item.dateAdded);
  return {
    source: "local",
    sourceId: `zotero:${item.libraryId}:${item.key}`,
    importedFrom: "zotero",
    title,
    url,
    note: note || null,
    author: item.creators.join(", ") || null,
    description: fields.abstractNote?.trim() || null,
    tags: item.tags,
    filePaths,
    savedAt: added,
    createdAt: added,
    publishedAt: zoteroDate(fields.date),
  };
}

function attachmentPath(
  attachment: ZoteroAttachment,
  dataDir: string,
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
  /** Paths relative to Zotero's base directory start with `attachments:`; that setting lives outside the data directory. */
  if (attachment.linkMode === LINK_MODE.linkedFile && isAbsolute(path)) {
    return path;
  }
  return null;
}

function webUrl(value: string | null | undefined): string | null {
  const url = value?.trim();
  return url && /^https?:\/\//i.test(url) ? url : null;
}

/** Zotero stores `dateAdded` as UTC `YYYY-MM-DD HH:MM:SS`. */
export function zoteroTimestamp(value: string): Date | undefined {
  const time = Date.parse(`${value.replace(" ", "T")}Z`);
  return Number.isNaN(time) ? undefined : new Date(time);
}

/**
 * Zotero stores a parsed date as `YYYY-MM-DD <as typed>`, with `00` for an unknown month or day.
 * @remarks An unknown month or day falls back to the first.
 */
export function zoteroDate(value: string | undefined): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!match) return undefined;
  const year = Number(match[1]);
  if (year === 0) return undefined;
  const month = Math.max(Number(match[2]), 1);
  const day = Math.max(Number(match[3]), 1);
  return new Date(Date.UTC(year, month - 1, day));
}

/**
 * Zotero keeps `zotero.sqlite` under an exclusive lock in WAL mode while it runs.
 * @remarks Reading a copy of the database and its WAL sees the latest changes without touching Zotero's files.
 */
export async function readZoteroLibrary(
  dataDir: string,
): Promise<ZoteroLibrary> {
  const copyDir = await mkdtemp(join(tmpdir(), "pond-zotero-"));
  try {
    const copy = join(copyDir, "zotero.sqlite");
    await copyFile(join(dataDir, "zotero.sqlite"), copy);
    await copyFile(join(dataDir, "zotero.sqlite-wal"), `${copy}-wal`).catch(
      () => undefined,
    );
    const db = new Database(copy);
    try {
      return queryZoteroLibrary(db);
    } finally {
      db.close();
    }
  } finally {
    await rm(copyDir, { recursive: true, force: true });
  }
}

const id = z.number().int();
const text = z.string();
const optionalText = z.string().nullable();

const CollectionRow = z.object({
  id,
  name: text,
  parentId: id.nullable(),
});
const ItemRow = z.object({
  id,
  libraryId: id,
  key: text,
  type: text,
  dateAdded: text,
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

/** Everything in Zotero's own and group libraries that isn't in its Trash; feeds are left out. */
function queryZoteroLibrary(db: Database.Database): ZoteroLibrary {
  const live = `
    i.itemID NOT IN (SELECT itemID FROM deletedItems)
    AND i.libraryID IN (SELECT libraryID FROM libraries WHERE type != 'feed')`;

  const collections = rows(
    db,
    CollectionRow,
    `SELECT c.collectionID AS id, c.collectionName AS name, c.parentCollectionID AS parentId
     FROM collections c
     JOIN libraries l ON l.libraryID = c.libraryID
     WHERE l.type != 'feed'
       AND c.collectionID NOT IN (SELECT collectionID FROM deletedCollections)`,
  );
  const collectionIds = new Set(collections.map((collection) => collection.id));
  /** A collection under a trashed parent moves to the top level. */
  for (const collection of collections) {
    if (
      collection.parentId !== null &&
      !collectionIds.has(collection.parentId)
    ) {
      collection.parentId = null;
    }
  }

  const items = new Map<number, ZoteroItem>();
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
    items.set(row.id, {
      libraryId: row.libraryId,
      key: row.key,
      dateAdded: row.dateAdded,
      fields: {},
      creators: [],
      tags: [],
      collectionIds: [],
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
      items.get(row.id)?.collectionIds.push(row.collectionId);
    }
  }

  for (const row of rows(
    db,
    NoteRow,
    `SELECT COALESCE(n.parentItemID, n.itemID) AS ownerId, n.note
     FROM itemNotes n
     JOIN items i ON i.itemID = n.itemID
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

  return { collections, items: [...items.values()] };
}
