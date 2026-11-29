import { saveFolders, saves } from "@pond/schema/db";
import type {
  ConnectedAccount,
  Folder,
  ImportCollection,
  SourceSyncPrefs,
} from "@pond/schema/db";
import { sourceLabel } from "@pond/schema/sources";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import log from "electron-log/main.js";
import {
  accountImportScope,
  collectionFiling,
} from "../../../shared/import-scope";
import { getDb } from "../../db";
import type { Db } from "../../db";
import { assignSaveFolders, createFolder, listFolders } from "../folders";
import { patchAccountSync } from "./accounts";
import { syncBaselineWhere } from "./sync-baseline";

export interface CollectionEntry {
  sourceId: string;
  collectionIds?: Array<string>;
}

/** Saves in no collection that go in the Source's own Folder: each one in the Library, or just these. */
export type UncollectedFiling =
  | { kind: "library" }
  | { kind: "saves"; sourceIds: ReadonlyArray<string> };

export interface UncollectedSave {
  saveId: string;
  sourceId: string;
  /** The post's Source ID for a split slide, which is what a collection walk reports; otherwise the save's own. */
  postSourceId: string;
}

export interface CollectionFolderStore {
  listFolders: () => Promise<Array<Folder>>;
  createFolder: (name: string, parentId: string | null) => Promise<Folder>;
  /** Save ids by source id, leaving out deleted saves and saves the import filters skipped. */
  saveIds: (
    source: ConnectedAccount["source"],
    sourceIds: Array<string>,
  ) => Promise<Map<string, string>>;
  folderIds: (saveIds: Array<string>) => Promise<Map<string, Array<string>>>;
  /** The Account's live saves in no Folder, leaving out ones only on another list, such as Likes. */
  folderlessSaves: (
    account: Pick<ConnectedAccount, "id" | "source">,
  ) => Promise<Array<UncollectedSave>>;
  assign: (
    assignments: Array<{ saveId: string; folderIds: Array<string> }>,
  ) => Promise<void>;
  rememberFolders: (
    accountId: string,
    patch: Pick<SourceSyncPrefs, "collectionFolders">,
  ) => Promise<void>;
}

const CHUNK = 500;

function chunks<T>(values: Array<T>): Array<Array<T>> {
  const out: Array<Array<T>> = [];
  for (let i = 0; i < values.length; i += CHUNK) {
    out.push(values.slice(i, i + CHUNK));
  }
  return out;
}

/** A save with no list kinds predates them, so it counts as saved. */
export function selectFolderlessSaves(
  db: Db,
  account: Pick<ConnectedAccount, "id" | "source">,
): Array<UncollectedSave> {
  return db
    .select({
      saveId: saves.id,
      sourceId: saves.sourceId,
      postSourceId: sql<string>`coalesce(json_extract(${saves.rawSlim}, '$.split.sourceId'), ${saves.sourceId})`,
    })
    .from(saves)
    .where(
      and(
        syncBaselineWhere(account),
        ne(saves.status, "skipped"),
        sql`not exists (select 1 from ${saveFolders} where ${saveFolders.saveId} = ${saves.id})`,
        sql`(json_array_length(${saves.listKinds}) = 0 or exists (select 1 from json_each(${saves.listKinds}) where value = 'saved'))`,
      ),
    )
    .all();
}

const defaultStore: CollectionFolderStore = {
  listFolders,
  createFolder: (name, parentId) => createFolder({ name, parentId }),
  async saveIds(source, sourceIds) {
    const db = await getDb();
    const found = new Map<string, string>();
    for (const batch of chunks(sourceIds)) {
      const rows = await db
        .select({ id: saves.id, sourceId: saves.sourceId })
        .from(saves)
        .where(
          and(
            eq(saves.source, source),
            inArray(saves.sourceId, batch),
            isNull(saves.deletedAt),
            ne(saves.status, "skipped"),
          ),
        );
      for (const row of rows) found.set(row.sourceId, row.id);
    }
    return found;
  },
  async folderIds(saveIds) {
    const db = await getDb();
    const found = new Map<string, Array<string>>();
    for (const batch of chunks(saveIds)) {
      const rows = await db
        .select({ saveId: saveFolders.saveId, folderId: saveFolders.folderId })
        .from(saveFolders)
        .where(inArray(saveFolders.saveId, batch));
      for (const row of rows) {
        found.set(row.saveId, [...(found.get(row.saveId) ?? []), row.folderId]);
      }
    }
    return found;
  },
  async folderlessSaves(account) {
    return selectFolderlessSaves(await getDb(), account);
  },
  async assign(assignments) {
    for (const batch of chunks(assignments)) {
      await assignSaveFolders(batch, false);
    }
  },
  async rememberFolders(accountId, patch) {
    await patchAccountSync(accountId, patch);
  },
};

function sameName(folder: Folder, name: string): boolean {
  return folder.name.trim().toLowerCase() === name.trim().toLowerCase();
}

interface ResolvedFolders {
  byCollection: Map<string, string>;
  /** The `Source` Folder the collection Folders sit in, created when it's missing. */
  root: () => Promise<Folder>;
}

/** Finds or creates `Source / collection` Folders, preferring the Folder this collection was filed into before. */
async function resolveCollectionFolders(
  account: Pick<ConnectedAccount, "id" | "source" | "sync">,
  collections: ReadonlyArray<ImportCollection>,
  store: CollectionFolderStore = defaultStore,
): Promise<ResolvedFolders> {
  const folders = await store.listFolders();
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const remembered = account.sync.collectionFolders ?? {};
  const resolved = new Map<string, string>();
  let root: Folder | null = null;
  const rootFolder = async (): Promise<Folder> => {
    if (root) return root;
    const label = sourceLabel(account.source);
    root =
      sharedParent(resolved, byId) ??
      folders.find(
        (folder) => folder.parentId === null && sameName(folder, label),
      ) ??
      (await store.createFolder(label, null));
    return root;
  };

  for (const collection of collections) {
    const known = remembered[collection.id];
    if (known && byId.has(known)) {
      resolved.set(collection.id, known);
      continue;
    }
    const parent = await rootFolder();
    const name = collection.name.trim() || collection.id;
    const existing = folders.find(
      (folder) => folder.parentId === parent.id && sameName(folder, name),
    );
    const folder = existing ?? (await store.createFolder(name, parent.id));
    folders.push(folder);
    byId.set(folder.id, folder);
    resolved.set(collection.id, folder.id);
  }

  const next = Object.fromEntries(resolved);
  const changed = Object.entries(next).some(
    ([collectionId, folderId]) => remembered[collectionId] !== folderId,
  );
  if (changed) {
    await store.rememberFolders(account.id, {
      collectionFolders: { ...remembered, ...next },
    });
  }
  return { byCollection: resolved, root: rootFolder };
}

/** A renamed `Source` Folder is still the one holding the collection Folders, so it's found by them rather than by name. */
function sharedParent(
  resolved: ReadonlyMap<string, string>,
  byId: ReadonlyMap<string, Folder>,
): Folder | null {
  const parents = new Set(
    [...resolved.values()].map((id) => byId.get(id)?.parentId ?? null),
  );
  const [parentId] = parents;
  if (parents.size !== 1 || !parentId) return null;
  return byId.get(parentId) ?? null;
}

/**
 * Adds each save from a collection walk to that collection's Folder, keeping
 * the Folders it already has. When every collection files, saves in no
 * collection go in the `Source` Folder itself, so it holds the whole saved
 * list the way the Source's own list does.
 */
export async function fileCollectionSaves(
  account: Pick<ConnectedAccount, "id" | "source" | "sync">,
  entries: ReadonlyArray<CollectionEntry>,
  store: CollectionFolderStore = defaultStore,
  everyCollection: ReadonlyArray<ImportCollection> = [],
  uncollected: UncollectedFiling | null = null,
): Promise<number> {
  const scope = accountImportScope(account.source, account.sync);
  const filing = collectionFiling(account.source, scope);
  const collections =
    filing === "picked"
      ? (scope?.collections ?? [])
      : filing === "every"
        ? everyCollection
        : [];
  if (collections.length === 0) return 0;
  const tagged = mergeTags(entries);
  const rootFiling = filing === "every" ? uncollected : null;
  if (tagged.length === 0 && !rootFiling) return 0;

  const folders = await resolveCollectionFolders(account, collections, store);
  const saveIds = await store.saveIds(
    account.source,
    tagged.map((entry) => entry.sourceId),
  );
  const current = await store.folderIds([...saveIds.values()]);
  const assignments: Array<{ saveId: string; folderIds: Array<string> }> = [];
  for (const entry of tagged) {
    const saveId = saveIds.get(entry.sourceId);
    if (!saveId) continue;
    const have = current.get(saveId) ?? [];
    const add = new Set<string>();
    for (const collectionId of entry.collectionIds ?? []) {
      const folderId = folders.byCollection.get(collectionId);
      if (folderId && !have.includes(folderId)) add.add(folderId);
    }
    if (add.size === 0) continue;
    assignments.push({ saveId, folderIds: [...have, ...add] });
  }
  if (assignments.length > 0) {
    await store.assign(assignments);
    log.info(
      `[pond sync:${account.source}] filed ${assignments.length} saves into collection Folders`,
    );
  }
  const rooted = rootFiling
    ? await fileUncollectedSaves(account, rootFiling, {
        collected: new Set(tagged.map((entry) => entry.sourceId)),
        root: folders.root,
        store,
      })
    : 0;
  return assignments.length + rooted;
}

/** Only a save in no Folder moves in, so a save you filed elsewhere stays where you put it. */
async function fileUncollectedSaves(
  account: Pick<ConnectedAccount, "id" | "source">,
  filing: UncollectedFiling,
  ctx: {
    collected: ReadonlySet<string>;
    root: () => Promise<Folder>;
    store: CollectionFolderStore;
  },
): Promise<number> {
  const { collected, store } = ctx;
  const candidates =
    filing.kind === "library"
      ? (await store.folderlessSaves(account)).filter(
          (save) =>
            !collected.has(save.sourceId) && !collected.has(save.postSourceId),
        )
      : await folderlessAmong(
          account,
          filing.sourceIds.filter((id) => !collected.has(id)),
          store,
        );
  if (candidates.length === 0) return 0;
  const root = await ctx.root();
  await store.assign(
    candidates.map((save) => ({ saveId: save.saveId, folderIds: [root.id] })),
  );
  log.info(
    `[pond sync:${account.source}] filed ${candidates.length} saves in no collection into ${root.name}`,
  );
  return candidates.length;
}

async function folderlessAmong(
  account: Pick<ConnectedAccount, "source">,
  sourceIds: Array<string>,
  store: CollectionFolderStore,
): Promise<Array<{ saveId: string }>> {
  if (sourceIds.length === 0) return [];
  const saveIds = [
    ...(await store.saveIds(account.source, sourceIds)).values(),
  ];
  const current = await store.folderIds(saveIds);
  return saveIds.flatMap((saveId) =>
    current.get(saveId)?.length ? [] : [{ saveId }],
  );
}

/** Filing is a convenience on top of the import, so a failure is logged and the sync still completes. */
export async function fileIntoFolders(
  account: Pick<ConnectedAccount, "id" | "source" | "sync">,
  entries: ReadonlyArray<CollectionEntry>,
  everyCollection: ReadonlyArray<ImportCollection> = [],
  uncollected: UncollectedFiling | null = null,
): Promise<void> {
  try {
    await fileCollectionSaves(
      account,
      entries,
      defaultStore,
      everyCollection,
      uncollected,
    );
  } catch (error) {
    log.warn(`[pond sync:${account.source}] filing into Folders failed`, error);
  }
}

/** A save can arrive from the list walk and from several collection walks in one run. */
function mergeTags(
  entries: ReadonlyArray<CollectionEntry>,
): Array<CollectionEntry> {
  const tags = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!entry.collectionIds?.length) continue;
    const ids = tags.get(entry.sourceId) ?? new Set<string>();
    for (const id of entry.collectionIds) ids.add(id);
    tags.set(entry.sourceId, ids);
  }
  return Array.from(tags, ([sourceId, ids]) => ({
    sourceId,
    collectionIds: [...ids],
  }));
}
