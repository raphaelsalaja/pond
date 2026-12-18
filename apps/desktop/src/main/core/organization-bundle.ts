import { existsSync } from "node:fs";
import { syncActions } from "@pond/schema/db";
import type { SyncAction } from "@pond/schema/db";
import { z } from "zod";
import type { Db } from "../db";
import { parseBundleJson, writeBundleJson } from "../lib/library-config";
import { createFollowedFile } from "./followed-file";

const FolderRow = z.object({
  id: z.string(),
  parent_id: z.string().nullable(),
  name: z.string(),
  color: z.string().nullable(),
  sort_order: z.number(),
  created_at: z.number(),
});
const FolderMetadataRow = z.object({
  folder_id: z.string(),
  description: z.string().nullable(),
  external_link: z.string().nullable(),
});
const ViewRow = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["saved_view", "smart_folder", "group"]),
  parent_id: z.string().nullable(),
  question: z.string().nullable(),
  query: z.string(),
  sort_key: z.string(),
  sort_dir: z.string(),
  layout: z.string().nullable(),
  sort_order: z.number(),
  created_at: z.number(),
});
export const OrganizationBundleSchema = z.object({
  folders: z.array(FolderRow),
  folderMetadata: z.array(FolderMetadataRow).optional().default([]),
  views: z.array(ViewRow),
});

export const organizationFile = createFollowedFile("organization.json");

/** Indexes that took in Folders since the Saves waiting for one were last read again. */
const foldersReloaded = new WeakSet<Db>();

function parseOrganizationText(text: string) {
  const read = parseBundleJson(text);
  return read
    ? (OrganizationBundleSchema.safeParse(read.data).data ?? null)
    : null;
}

export function writeOrganizationBundle(db: Db, root: string): void {
  const data = OrganizationBundleSchema.parse({
    folders: db.$raw
      .prepare("select * from folders order by sort_order,id")
      .all(),
    folderMetadata: db.$raw
      .prepare("select * from folder_metadata order by folder_id")
      .all(),
    views: db.$raw
      .prepare("select * from saved_views order by sort_order,id")
      .all(),
  });
  const file = organizationFile.pathIn(root);
  organizationFile.remember(db, root, writeBundleJson(file, data));
}

/**
 * Writes `organization.json` back when it's missing or can't be read. Every edit already
 * writes it, so a readable file is current or holds another Mac's change, which stays.
 */
export function restoreOrganizationBundle(db: Db, root: string): void {
  organizationFile.underWriteLock(db, root, () => {
    const text = organizationFile.read(root);
    if (text !== null && parseOrganizationText(text)) return;
    writeOrganizationBundle(db, root);
  });
}

/**
 * Applies an `organization.json` that changed since Pond last wrote or read it, such as
 * one synced from another Mac, and records the actions that make open windows refetch
 * Folders and saved views. Returns none when nothing new was applied; a file that is
 * still arriving and doesn't parse yet is left for the next change.
 */
export function reloadOrganizationBundle(
  db: Db,
  root: string,
  actorReason: string,
): Array<SyncAction> {
  if (organizationFile.readChanged(db, root) === null) return [];
  return organizationFile.underWriteLock(db, root, () => {
    const text = organizationFile.readChanged(db, root);
    const data = text === null ? null : parseOrganizationText(text);
    if (text === null || !data) return [];
    applyOrganizationBundle(db, data);
    organizationFile.remember(db, root, text);
    foldersReloaded.add(db);
    return db
      .insert(syncActions)
      .values(
        (["folder", "saved_view"] as const).map((modelName) => ({
          modelName,
          modelId: "organization",
          action: "U" as const,
          data: null,
          actor: "system" as const,
          actorReason,
        })),
      )
      .returning()
      .all();
  });
}

/** Whether Folders were reloaded since this was last asked. An edit can reload them before the watcher does. */
export function takeFoldersReloaded(db: Db): boolean {
  return foldersReloaded.delete(db);
}

/**
 * Moves Folders and saved views whose parent is gone to the top level. One Mac can add a
 * Folder inside another that this Mac deletes, and the sidebar only shows what it reaches from the top.
 */
export function liftOrphans(db: Db): void {
  for (const table of ["folders", "saved_views"]) {
    db.$raw
      .prepare(
        `update ${table} set parent_id = null where parent_id is not null and parent_id not in (select id from ${table})`,
      )
      .run();
  }
}

export function hydrateOrganizationBundle(db: Db, root: string): void {
  organizationFile.underWriteLock(db, root, () => {
    if (!existsSync(organizationFile.pathIn(root))) {
      writeOrganizationBundle(db, root);
      return;
    }
    const text = organizationFile.read(root);
    const read = text === null ? null : parseBundleJson(text);
    if (text === null || !read) {
      throw new Error(
        "Library organization could not be read. Restore a verified backup.",
      );
    }
    applyOrganizationBundle(db, OrganizationBundleSchema.parse(read.data));
    organizationFile.remember(db, root, text);
  });
}

function applyOrganizationBundle(
  db: Db,
  data: z.infer<typeof OrganizationBundleSchema>,
): void {
  db.$raw.transaction(() => {
    const folder = db.$raw.prepare(
      "insert into folders (id,parent_id,name,color,sort_order,created_at) values (@id,@parent_id,@name,@color,@sort_order,@created_at) on conflict(id) do update set parent_id=excluded.parent_id,name=excluded.name,color=excluded.color,sort_order=excluded.sort_order",
    );
    for (const row of data.folders) folder.run(row);
    const metadata = db.$raw.prepare(
      "insert into folder_metadata (folder_id,description,external_link) values (@folder_id,@description,@external_link) on conflict(folder_id) do update set description=excluded.description,external_link=excluded.external_link",
    );
    for (const row of data.folderMetadata) metadata.run(row);
    const view = db.$raw.prepare(
      "insert into saved_views (id,name,kind,parent_id,question,query,sort_key,sort_dir,layout,sort_order,created_at) values (@id,@name,@kind,@parent_id,@question,@query,@sort_key,@sort_dir,@layout,@sort_order,@created_at) on conflict(id) do update set name=excluded.name,kind=excluded.kind,parent_id=excluded.parent_id,question=excluded.question,query=excluded.query,sort_key=excluded.sort_key,sort_dir=excluded.sort_dir,layout=excluded.layout,sort_order=excluded.sort_order",
    );
    for (const row of data.views) view.run(row);
    db.$raw
      .prepare(
        "delete from folder_metadata where folder_id not in (select value from json_each(?))",
      )
      .run(JSON.stringify(data.folderMetadata.map((row) => row.folder_id)));
    db.$raw
      .prepare(
        "delete from folders where id not in (select value from json_each(?))",
      )
      .run(JSON.stringify(data.folders.map((row) => row.id)));
    db.$raw
      .prepare(
        "delete from saved_views where id not in (select value from json_each(?))",
      )
      .run(JSON.stringify(data.views.map((row) => row.id)));
  })();
}
