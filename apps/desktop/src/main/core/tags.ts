import {
  saves as savesTable,
  tagGroupMembers,
  tags as tagsTable,
} from "@pond/schema/db";
import type { NewTag, Tag } from "@pond/schema/db";
import { labelKey, normalizeLabelName } from "@pond/schema/label-name";
import type { Transaction } from "@pond/schema/tx";
import type { OkResult } from "@shared/query-contracts-shared";
import { eq, inArray, sql } from "drizzle-orm";
import { ulid } from "ulid";
import type { Db } from "../db";
import { getDb } from "../db";
import { executeBatch, executeTransaction } from "./executor";
import { recordBatchForUndo } from "./undo";

interface CreateTagInput {
  name: string;
}

export function tagKey(name: string) {
  return name.normalize("NFC").trim().toLowerCase();
}

export function indexTags<T extends Pick<Tag, "name">>(tags: ReadonlyArray<T>) {
  const byName = new Map(tags.map((tag) => [tagKey(tag.name), tag]));
  /** A legacy C++ and C can coexist. Only normalize an unregistered spelling on a Save. */
  function savedKey(name: string) {
    const key = tagKey(name);
    return byName.has(key) ? key : labelKey(name) || key;
  }
  function targetName(name: string) {
    return byName.has(tagKey(name)) ? name.trim() : normalizeLabelName(name);
  }
  return { byName, savedKey, targetName };
}

async function loadTagIndex(db: Db) {
  return indexTags(await db.select().from(tagsTable));
}

async function savesWithTag(
  db: Db,
  key: string,
  savedKey: (name: string) => string,
) {
  const rows = await db
    .select({ id: savesTable.id, tags: savesTable.tags })
    .from(savesTable)
    .where(sql`${savesTable.tags} != '[]'`);
  return rows.filter((row) => row.tags?.some((tag) => savedKey(tag) === key));
}

export async function tagSaveIds(name: string) {
  const db = await getDb();
  const { savedKey } = await loadTagIndex(db);
  const rows = await savesWithTag(db, tagKey(name), savedKey);
  return rows.map((row) => row.id).sort();
}

export async function listTags({
  limit,
  offset = 0,
}: { limit?: number; offset?: number } = {}) {
  const db = await getDb();
  const query = db.select().from(tagsTable);
  if (limit === undefined && offset === 0) return await query;
  return await query
    .orderBy(tagsTable.id)
    .limit(limit ?? Number.MAX_SAFE_INTEGER)
    .offset(offset);
}

export async function createTag(input: CreateTagInput): Promise<OkResult> {
  const name = normalizeLabelName(input.name);
  if (!name) return { ok: false, error: "Enter a tag name." };
  const data: NewTag = {
    id: ulid(),
    name,
    usageCount: 0,
  };
  await executeTransaction({
    kind: "create",
    model: "tag",
    id: data.id,
    data,
    meta: { actor: "user", actorReason: "tag-create" },
  });
  return { ok: true };
}

export async function renameTag(
  from: string,
  to: string,
): Promise<OkResult<{ affected: number }>> {
  const db = await getDb();
  const { byName, savedKey, targetName } = await loadTagIndex(db);
  const fromKey = tagKey(from);
  const toStored = targetName(to);
  const toKey = tagKey(toStored);
  if (!fromKey || !toStored) {
    return { ok: false, error: "Enter a tag name." };
  }
  const fromCanon = byName.get(fromKey);

  if (fromKey !== toKey) {
    const toCanon = byName.get(toKey);
    if (fromCanon && toCanon && fromCanon.id !== toCanon.id) {
      return mergeTags(from, to);
    }
  }

  const all = await savesWithTag(db, fromKey, savedKey);
  const txs: Array<Transaction> = [];
  for (const row of all) {
    const current = (row.tags ?? []).slice();
    const idx = current.findIndex((t) => savedKey(t) === fromKey);
    if (idx === -1) continue;
    const collidesWithExistingTarget =
      fromKey !== toKey && current.some((t) => savedKey(t) === toKey);
    if (collidesWithExistingTarget) {
      current.splice(idx, 1);
    } else {
      if (current[idx] === toStored) continue;
      current[idx] = toStored;
    }
    txs.push({
      kind: "update",
      model: "save",
      id: row.id,
      patch: { tags: current },
      before: { tags: row.tags ?? undefined },
      meta: { actor: "user", actorReason: "tag-rename" },
    });
  }

  if (fromCanon && fromCanon.name !== toStored) {
    txs.push({
      kind: "update",
      model: "tag",
      id: fromCanon.id,
      patch: { name: toStored },
      before: fromCanon,
      meta: { actor: "user", actorReason: "tag-rename" },
    });
  }

  if (txs.length === 0) return { ok: true, affected: 0 };
  await executeBatch(txs);
  recordBatchForUndo(txs);
  return { ok: true, affected: txs.length };
}

async function removeTag(
  db: Db,
  tag: Tag,
  actorReason: "tag-merge" | "tag-delete",
): Promise<Array<Transaction>> {
  const meta = { actor: "user", actorReason } as const;
  const members = await db
    .select()
    .from(tagGroupMembers)
    .where(eq(tagGroupMembers.tagId, tag.id));
  /** SQLite cascades these deletes. Recording them first lets Undo recreate the tag before its memberships. */
  const txs = members.map((member): Transaction => ({
    kind: "delete",
    model: "tag_group_member",
    id: `${member.tagId}:${member.groupId}`,
    before: member,
    meta,
  }));
  txs.push({ kind: "delete", model: "tag", id: tag.id, before: tag, meta });
  return txs;
}

export async function mergeTags(
  from: string,
  to: string,
): Promise<OkResult<{ affected: number }>> {
  const db = await getDb();
  const { byName, savedKey, targetName } = await loadTagIndex(db);
  const fromKey = tagKey(from);
  const toStored = targetName(to);
  const toKey = tagKey(toStored);
  if (!fromKey || !toStored || fromKey === toKey) {
    return { ok: false, error: "Choose a different tag to merge into." };
  }

  const fromRow = byName.get(fromKey);
  const toRow = byName.get(toKey);

  const all = await savesWithTag(db, fromKey, savedKey);
  const txs: Array<Transaction> = [];
  for (const row of all) {
    const current = (row.tags ?? []).slice();
    const idx = current.findIndex((t) => savedKey(t) === fromKey);
    if (idx === -1) continue;
    if (current.some((t) => savedKey(t) === toKey)) {
      current.splice(idx, 1);
    } else {
      current[idx] = toStored;
    }
    txs.push({
      kind: "update",
      model: "save",
      id: row.id,
      patch: { tags: current },
      before: { tags: row.tags ?? undefined },
      meta: { actor: "user", actorReason: "tag-merge" },
    });
  }

  if (fromRow && toRow && fromRow.id !== toRow.id) {
    txs.push(...(await removeTag(db, fromRow, "tag-merge")));
  } else if (fromRow && !toRow) {
    txs.push({
      kind: "update",
      model: "tag",
      id: fromRow.id,
      patch: { name: toStored },
      before: fromRow,
      meta: { actor: "user", actorReason: "tag-merge" },
    });
  }

  if (txs.length === 0) return { ok: true, affected: 0 };
  await executeBatch(txs);
  recordBatchForUndo(txs);
  return {
    ok: true,
    affected: txs.filter((tx) => tx.model !== "tag_group_member").length,
  };
}

interface TagPatch {
  starred?: boolean;
  description?: string | null;
}

export async function updateTag(
  name: string,
  patch: TagPatch,
): Promise<OkResult> {
  const { byName } = await loadTagIndex(await getDb());
  const row = byName.get(tagKey(name));
  if (!row) return { ok: false, error: "Tag not found." };

  const next: TagPatch = {};
  if ("starred" in patch) next.starred = Boolean(patch.starred);
  if ("description" in patch) {
    const description = patch.description?.trim() ?? "";
    next.description = description || null;
  }
  if (Object.keys(next).length === 0) return { ok: true };

  await executeTransaction({
    kind: "update",
    model: "tag",
    id: row.id,
    patch: next,
    before: row,
    meta: { actor: "user", actorReason: "tag-update" },
  });
  return { ok: true };
}

export async function deleteTag(
  name: string,
  action: "delete" | "convertToGroup" = "delete",
): Promise<OkResult<{ affected: number }>> {
  const key = tagKey(name);
  const db = await getDb();
  const { byName, savedKey } = await loadTagIndex(db);
  const all = await savesWithTag(db, key, savedKey);
  const txs: Array<Transaction> = [];
  for (const row of all) {
    const current = (row.tags ?? []).filter((t) => savedKey(t) !== key);
    if (current.length === (row.tags?.length ?? 0)) continue;
    txs.push({
      kind: "update",
      model: "save",
      id: row.id,
      patch: { tags: current },
      before: { tags: row.tags ?? undefined },
      meta: { actor: "user", actorReason: "tag-delete" },
    });
  }
  const tagRow = byName.get(key);
  if (tagRow) {
    txs.push(...(await removeTag(db, tagRow, "tag-delete")));
  }
  if (txs.length === 0) return { ok: true, affected: 0 };
  await executeBatch(txs);
  if (action === "delete") recordBatchForUndo(txs);
  return {
    ok: true,
    affected: txs.filter((tx) => tx.model !== "tag_group_member").length,
  };
}

export function normalizeTagList(names: Array<string>): Array<string> {
  return appendTags([], names);
}

/** Normalize incoming names only. A saved tag may predate the current naming rules. */
export function appendTags(
  current: ReadonlyArray<string>,
  names: ReadonlyArray<string>,
  normalize = normalizeLabelName,
): Array<string> {
  const seen = new Set(current.map(tagKey));
  const out = [...current];
  for (const raw of names) {
    const n = normalize(raw);
    if (!n) continue;
    const key = tagKey(n);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  return out;
}

export async function setSaveTags(
  saveId: string,
  next: Array<string>,
): Promise<OkResult> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(savesTable)
    .where(eq(savesTable.id, saveId));
  const row = rows[0];
  if (!row) return { ok: false, error: "Save not found." };
  const existing = await listTags();
  const normalized = appendTags([], next, indexTags(existing).targetName);
  const registry = planTagRegistryUpdates(normalized, existing);
  await executeBatch([
    ...registry,
    {
      kind: "update",
      model: "save",
      id: saveId,
      patch: { tags: normalized },
      before: { tags: row.tags },
      meta: { actor: "user", actorReason: "save-tags-set" },
    },
  ]);
  return { ok: true };
}

/** Adds tags to each save, keeping the tags it already has. */
export async function addTagsToSaves(
  saveIds: ReadonlyArray<string>,
  names: Array<string>,
  actorReason: string,
): Promise<number> {
  const add = normalizeTagList(names);
  if (add.length === 0 || saveIds.length === 0) return 0;
  const db = await getDb();
  const txs: Array<Transaction> = [];
  for (let offset = 0; offset < saveIds.length; offset += 500) {
    const rows = await db
      .select({ id: savesTable.id, tags: savesTable.tags })
      .from(savesTable)
      .where(inArray(savesTable.id, saveIds.slice(offset, offset + 500)));
    for (const row of rows) {
      const next = appendTags(row.tags, add);
      if (next.length === row.tags.length) continue;
      txs.push({
        kind: "update",
        model: "save",
        id: row.id,
        patch: { tags: next },
        before: { tags: row.tags },
        meta: { actor: "system", actorReason },
      });
    }
  }
  if (txs.length === 0) return 0;
  await executeBatch([...(await prepareTagRegistryUpdates(add)), ...txs]);
  return txs.length;
}

export function planTagRegistryUpdates(
  names: Array<string>,
  existing: ReadonlyArray<Pick<Tag, "id" | "name" | "lastUsedAt">>,
  now = new Date(),
): Array<Transaction> {
  const { byName, targetName } = indexTags(existing);
  return appendTags([], names, targetName).map((name): Transaction => {
    const row = byName.get(tagKey(name));
    if (row) {
      return {
        kind: "update",
        model: "tag",
        id: row.id,
        patch: { lastUsedAt: now },
        before: { lastUsedAt: row.lastUsedAt },
        meta: { actor: "system", actorReason: "tag-bump-last-used" },
      };
    }
    const id = ulid();
    return {
      kind: "create",
      model: "tag",
      id,
      data: { id, name, usageCount: 0, lastUsedAt: now },
      meta: { actor: "system", actorReason: "tag-autocreate" },
    };
  });
}

export async function prepareTagRegistryUpdates(
  names: Array<string>,
): Promise<Array<Transaction>> {
  if (names.length === 0) {
    return [];
  }
  return planTagRegistryUpdates(names, await listTags());
}
