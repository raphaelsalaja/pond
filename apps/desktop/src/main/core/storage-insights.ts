import { MEDIA_TYPES, saveFolders, saves } from "@pond/schema/db";
import type { MediaType } from "@pond/schema/db";
import { FIELD_DESCRIPTORS, fileExtension } from "@pond/schema/filters/fields";
import { isAuxiliaryKind } from "@shared/save-file-names";
import { and, asc, desc, eq, gt, gte, isNull, ne, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import type {
  DuplicateStorageResult,
  FolderStorage,
  LargestFile,
  LargestFilesResult,
  LargestSavesResult,
  StorageAttributionResult,
  StorageOrder,
  StorageShare,
} from "../../shared/storage-insights";
import type { Db } from "../db";

export interface LargestSavesInput {
  limit: number;
  search?: string;
  mediaType?: MediaType;
  source?: string;
  minBytes?: number;
  order?: StorageOrder;
}

export interface LargestFilesInput {
  limit: number;
  search?: string;
  kind?: string;
  extension?: string;
  order?: StorageOrder;
}

const SHARE_LIMIT = 12;
const FOLDER_LIMIT = 24;
const EXTENSION_FACETS = 40;

const LIVE = and(isNull(saves.deletedAt), ne(saves.status, "skipped"));

type ShareTotals = Map<string, { bytes: number; saves: number }>;

const FolderTreeRows = z.array(
  z.object({ rootId: z.string(), name: z.string(), folderId: z.string() }),
);

function isMediaType(value: string | null): value is MediaType {
  return MEDIA_TYPES.some((type) => type === value);
}

/** Groups match the Library's own filter projections, so each row opens the Saves it counted. */
function filterProjection(id: "type" | "source"): SQL {
  const projection = FIELD_DESCRIPTORS[id].sqlProjection?.();
  if (!projection) throw new Error(`The ${id} filter has no SQL projection.`);
  return projection;
}

function fileName(path: string): string {
  return path.split(/[\\/]/).at(-1) || path;
}

/** Ranks Saves by their recorded file size, which can differ from bytes on disk; Trash is left out. */
export function largestSaves(
  db: Db,
  input: LargestSavesInput,
): LargestSavesResult {
  const sized = [
    isNull(saves.deletedAt),
    ne(saves.status, "skipped"),
    gt(saves.fileSize, 0),
  ];
  const filters: Array<SQL | undefined> = [...sized];
  const search = input.search?.trim().toLowerCase();
  if (search) {
    filters.push(
      or(
        sql`instr(lower(coalesce(${saves.title}, '')), ${search}) > 0`,
        sql`instr(lower(${saves.url}), ${search}) > 0`,
      ),
    );
  }
  if (input.mediaType) {
    filters.push(eq(saves.mediaType, input.mediaType));
  }
  if (input.source) {
    filters.push(sql`${saves.source} = ${input.source}`);
  }
  if (input.minBytes) {
    filters.push(gte(saves.fileSize, input.minBytes));
  }
  const rows = db
    .select({
      id: saves.id,
      title: saves.title,
      url: saves.url,
      source: saves.source,
      mediaType: saves.mediaType,
      files: saves.files,
      fileSize: saves.fileSize,
    })
    .from(saves)
    .where(and(...filters))
    .orderBy(
      input.order === "smallest" ? asc(saves.fileSize) : desc(saves.fileSize),
      asc(saves.id),
    )
    .limit(input.limit)
    .all();
  const facets = db
    .selectDistinct({ source: saves.source, mediaType: saves.mediaType })
    .from(saves)
    .where(and(...sized))
    .all();
  return {
    saves: rows.map((row) => ({
      id: row.id,
      title: row.title,
      url: row.url,
      source: row.source,
      mediaType: row.mediaType,
      fileCount: row.files?.length ?? 0,
      fileSize: row.fileSize ?? 0,
    })),
    sources: [...new Set(facets.map((row) => row.source))].sort(),
    mediaTypes: [
      ...new Set(facets.map((row) => row.mediaType).filter(isMediaType)),
    ].sort(),
  };
}

/** SQLite's `lower()` folds ASCII letters only. */
function lowerAscii(text: string): string {
  return text.replaceAll(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Ranks single files across Saves; only the file name leaves main, never its path on disk. */
export function largestFiles(
  db: Db,
  input: LargestFilesInput,
): LargestFilesResult {
  const search = input.search?.trim().toLowerCase();
  const direction = input.order === "smallest" ? 1 : -1;
  const kinds = new Set<string>();
  const extensions: ShareTotals = new Map();
  const matches: Array<LargestFile> = [];
  const rows = db
    .select({
      id: saves.id,
      title: saves.title,
      url: saves.url,
      files: saves.files,
    })
    .from(saves)
    .where(LIVE)
    .all();
  for (const row of rows) {
    for (const [fileIndex, file] of row.files.entries()) {
      if (!(file.size > 0)) continue;
      const path = file.path ?? "";
      const kind = file.kind ?? "file";
      const extension = fileExtension(path);
      kinds.add(kind);
      if (extension !== null) addShare(extensions, extension, file.size);
      if (search && !lowerAscii(path).includes(search)) continue;
      if (input.kind && kind !== input.kind) continue;
      if (input.extension && extension !== input.extension) continue;
      matches.push({
        saveId: row.id,
        saveTitle: row.title,
        saveUrl: row.url,
        fileIndex,
        name: fileName(path),
        kind,
        extension,
        size: file.size,
      });
    }
  }
  matches.sort(
    (left, right) =>
      direction * (left.size - right.size) ||
      compareText(left.saveId, right.saveId) ||
      left.fileIndex - right.fileIndex,
  );
  return {
    files: matches.slice(0, input.limit),
    kinds: [...kinds].sort(),
    extensions: topShares(extensions, EXTENSION_FACETS).map(
      (share) => share.key,
    ),
  };
}

function addShare(totals: ShareTotals, key: string, bytes: number): void {
  const total = totals.get(key);
  if (total) {
    total.bytes += bytes;
    total.saves += 1;
  } else {
    totals.set(key, { bytes, saves: 1 });
  }
}

/** Equal sizes rank by key, so the order never depends on which Save was read first. */
function topShares(
  totals: ShareTotals,
  limit: number,
  ties: "ascending" | "descending" = "descending",
): Array<StorageShare> {
  const direction = ties === "ascending" ? 1 : -1;
  return Array.from(totals, ([key, total]) => ({ key, ...total }))
    .sort(
      (left, right) =>
        right.bytes - left.bytes ||
        direction * compareText(left.key, right.key),
    )
    .slice(0, limit);
}

/** A Save in two folders counts toward both, but toward its top-level folder only once. */
function folderShares(
  db: Db,
  saveBytes: ReadonlyMap<string, number>,
): Array<FolderStorage> {
  const tree = FolderTreeRows.parse(
    db.all(
      sql`with recursive tree(root_id, name, folder_id) as (
        select id, name, id from folders
        where parent_id is null or parent_id not in (select id from folders)
        union
        select tree.root_id, tree.name, folders.id
        from tree join folders on folders.parent_id = tree.folder_id
      )
      select root_id as rootId, name, folder_id as folderId from tree`,
    ),
  );
  const roots = new Map(tree.map((row) => [row.folderId, row.rootId]));
  const names = new Map(tree.map((row) => [row.rootId, row.name]));
  const members = new Map<string, Set<string>>();
  for (const { saveId, folderId } of db.select().from(saveFolders).all()) {
    const rootId = roots.get(folderId);
    if (!rootId) continue;
    const counted = members.get(rootId);
    if (counted) counted.add(saveId);
    else members.set(rootId, new Set([saveId]));
  }
  const totals: ShareTotals = new Map();
  for (const [rootId, saveIds] of members) {
    for (const saveId of saveIds) {
      const bytes = saveBytes.get(saveId);
      if (bytes) addShare(totals, rootId, bytes);
    }
  }
  return topShares(totals, FOLDER_LIMIT, "ascending").map(
    ({ key, ...total }) => ({
      id: key,
      name: names.get(key) ?? "",
      ...total,
    }),
  );
}

/**
 * Splits the bytes Saves record for their files by type, source, extension, and top-level folder.
 * @remarks Reads the Library once and adds up in TypeScript. One SQL statement per split parsed every Save's `files` again each time.
 */
export function storageAttribution(db: Db): StorageAttributionResult {
  const types: ShareTotals = new Map();
  const sources: ShareTotals = new Map();
  const extensions: ShareTotals = new Map();
  const saveBytes = new Map<string, number>();
  let totalBytes = 0;
  let unsizedFiles = 0;
  const rows = db
    .select({
      id: saves.id,
      type: sql<string>`${filterProjection("type")}`,
      source: sql<string>`${filterProjection("source")}`,
      files: saves.files,
    })
    .from(saves)
    .where(LIVE)
    .all();
  for (const row of rows) {
    let bytes = 0;
    /** `files[].size`, since `file_size` can hold only the first file. */
    const extensionBytes = new Map<string, number>();
    for (const file of row.files) {
      if (!(file.size > 0)) {
        unsizedFiles += 1;
        continue;
      }
      bytes += file.size;
      const extension = fileExtension(file.path ?? "");
      if (extension === null) continue;
      extensionBytes.set(
        extension,
        (extensionBytes.get(extension) ?? 0) + file.size,
      );
    }
    if (!bytes) continue;
    totalBytes += bytes;
    saveBytes.set(row.id, bytes);
    if (row.type) addShare(types, row.type, bytes);
    if (row.source) addShare(sources, row.source, bytes);
    for (const [extension, size] of extensionBytes) {
      addShare(extensions, extension, size);
    }
  }
  return {
    totalBytes,
    saves: saveBytes.size,
    unsizedFiles,
    types: topShares(types, SHARE_LIMIT),
    sources: topShares(sources, SHARE_LIMIT),
    extensions: topShares(extensions, SHARE_LIMIT),
    folders: folderShares(db, saveBytes),
  };
}

/** Each Save keeps its own copy on disk, so every exact duplicate past the first is extra space. */
export function duplicateStorage(db: Db): DuplicateStorageResult {
  const rows = db
    .select({ id: saves.id, files: saves.files })
    .from(saves)
    .where(and(isNull(saves.deletedAt), ne(saves.status, "skipped")))
    .all();
  const byContent = new Map<
    string,
    { ids: Array<string>; bytes: number | null }
  >();
  for (const row of rows) {
    const originals = (row.files ?? []).filter(
      (file) => !isAuxiliaryKind(file.kind),
    );
    if (!originals.length || originals.some((file) => !file.sha256)) continue;
    const key = originals
      .map((file) => file.sha256.toLowerCase())
      .sort()
      .join(":");
    const group = byContent.get(key) ?? {
      ids: [],
      bytes: originals.every((file) => file.size > 0)
        ? originals.reduce((sum, file) => sum + file.size, 0)
        : null,
    };
    group.ids.push(row.id);
    byContent.set(key, group);
  }
  const exact = [...byContent.values()].filter((group) => group.ids.length > 1);
  let extraBytes = 0;
  for (const group of exact) {
    if (group.bytes !== null) {
      extraBytes += group.bytes * (group.ids.length - 1);
    }
  }
  const ids = exact.flatMap((group) => group.ids);
  return { groups: exact.length, saves: ids.length, extraBytes, ids };
}
