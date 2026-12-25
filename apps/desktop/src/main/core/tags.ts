import {
  saves as savesTable,
  tagGroupMembers,
  tags as tagsTable,
} from "@pond/schema/db";
import type { NewTag, Tag } from "@pond/schema/db";
import { normalizeLabelName, tagKey } from "@pond/schema/label-name";
import type { Transaction } from "@pond/schema/tx";
import type { OkResult } from "@shared/query-contracts-shared";
import { eq, inArray, sql } from "drizzle-orm";
import { ulid } from "ulid";
import type { Db } from "../db";
import { getDb } from "../db";
import { libraryRoot } from "../paths";
import {
  broadcastSyncAction,
  executeBatch,
  executeTransaction,
  withMutationScope,
} from "./executor";
import { planTagCleanup } from "./tag-cleanup";
import { reloadTagsWithActions } from "./tags-bundle";
import { recordBatchForUndo } from "./undo";

interface CreateTagInput {
  name: string;
}

export function indexTags<T extends Pick<Tag, "name">>(tags: ReadonlyArray<T>) {
  const matches = Map.groupBy(tags, (tag) => tagKey(tag.name));
  /** Use exact spelling only when the Library already contains variants such as Motion and motion. */
  function keyFor(name: string) {
    const key = tagKey(name);
    return (matches.get(key)?.length ?? 0) > 1 ? name.trim() : key;
  }
  const byName = new Map(tags.map((tag) => [keyFor(tag.name), tag]));
  /** A legacy C++ and C can coexist. Only normalize an unregistered spelling on a Save. */
  function savedKey(name: string) {
    const key = keyFor(name);
    return byName.has(key) ? key : keyFor(normalizeLabelName(name)) || key;
  }
  function targetName(name: string) {
    return byName.has(keyFor(name)) ? name.trim() : normalizeLabelName(name);
  }
  return { byName, matches, keyFor, savedKey, targetName };
}

async function loadTagIndex(db: Db) {
  return indexTags(await db.select().from(tagsTable));
}

async function savesWithTags(db: Db, matches: (name: string) => boolean) {
  const rows = await db
    .select({ id: savesTable.id, tags: savesTable.tags })
    .from(savesTable)
    .where(sql`${savesTable.tags} != '[]'`);
  return rows.filter((row) => row.tags.some(matches));
}

async function selectTags(db: Db, names: string | Array<string>, to?: string) {
  /** Plan Undo against any memberships that have synced since the last scan. */
  for (const action of reloadTagsWithActions(
    db,
    libraryRoot(),
    "library-scan",
  )) {
    broadcastSyncAction(action);
  }
  const { byName, matches, keyFor, savedKey, targetName } =
    await loadTagIndex(db);
  const keys = new Set((Array.isArray(names) ? names : [names]).map(keyFor));
  const target = to === undefined ? undefined : targetName(to);
  const targetKey = target && keyFor(target);
  if (targetKey) keys.delete(targetKey);
  /** A Save can use ALPHA. Only include that spelling when both Alpha and alpha are selected. */
  const allVariants = new Set<string>();
  for (const [key, variants] of matches) {
    if (
      variants.length > 1 &&
      variants.every((tag) => keys.has(keyFor(tag.name)))
    ) {
      allVariants.add(key);
    }
  }
  const isSource = (name: string) => {
    const key = savedKey(name);
    return key !== targetKey && (keys.has(key) || allVariants.has(tagKey(key)));
  };
  const isTarget = (name: string) => savedKey(name) === targetKey;
  const sources = Array.from(keys).flatMap((key) => byName.get(key) ?? []);
  const destination = targetKey ? byName.get(targetKey) : undefined;
  const saves = keys.size ? await savesWithTags(db, isSource) : [];
  return {
    keys,
    sources,
    destination,
    targetName: destination?.name ?? target,
    saves,
    isSource,
    isTarget,
  };
}

export async function tagSaveIds(names: string | Array<string>, to?: string) {
  const { saves } = await selectTags(await getDb(), names, to);
  return saves.map((row) => row.id).sort();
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

function createTagTransaction(name: string): Transaction {
  const data: NewTag = {
    id: ulid(),
    name,
    usageCount: 0,
  };
  return {
    kind: "create",
    model: "tag",
    id: data.id,
    data,
    meta: { actor: "user", actorReason: "tag-create" },
  };
}

export async function createTag(input: CreateTagInput): Promise<OkResult> {
  const name = normalizeLabelName(input.name);
  if (!name) return { ok: false, error: "Enter a tag name." };
  await executeTransaction(createTagTransaction(name));
  return { ok: true };
}

/** Creates many tags with one write of `tags.json`, skipping names with nothing left to store. */
export async function createTags(names: ReadonlyArray<string>): Promise<void> {
  await executeBatch(
    names.flatMap((raw) => {
      const name = normalizeLabelName(raw);
      return name ? [createTagTransaction(name)] : [];
    }),
  );
}

export async function renameTag(
  from: string,
  to: string,
): Promise<OkResult<{ affected: number }>> {
  const db = await getDb();
  const { byName, keyFor, savedKey, targetName } = await loadTagIndex(db);
  const fromKey = keyFor(from);
  const toStored = targetName(to);
  const toKey = keyFor(toStored);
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

  const all = await savesWithTags(db, (name) => savedKey(name) === fromKey);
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

async function cleanTags(
  names: string | Array<string>,
  to?: string,
  action: "delete" | "convertToGroup" = "delete",
): Promise<OkResult<{ affected: number }>> {
  return withMutationScope(async () => {
    const db = await getDb();
    const selection = await selectTags(db, names, to);
    if (to !== undefined && (!selection.targetName || !selection.keys.size)) {
      return { ok: false, error: "Choose a different tag to merge into." };
    }
    if (!selection.keys.size || selection.keys.has("")) {
      return { ok: false, error: "Enter a tag name." };
    }
    const memberships = await db
      .select()
      .from(tagGroupMembers)
      .orderBy(tagGroupMembers.sortOrder);
    const txs = planTagCleanup({ ...selection, memberships });
    if (!txs.length) return { ok: true, affected: 0 };
    await executeBatch(txs);
    if (action !== "convertToGroup") recordBatchForUndo(txs);
    return {
      ok: true,
      affected: txs.filter((tx) => tx.model !== "tag_group_member").length,
    };
  });
}

export function mergeTags(from: string | Array<string>, to: string) {
  return cleanTags(from, to);
}

interface TagPatch {
  starred?: boolean;
  description?: string | null;
}

export async function updateTag(
  name: string,
  patch: TagPatch,
): Promise<OkResult> {
  const { byName, keyFor } = await loadTagIndex(await getDb());
  const row = byName.get(keyFor(name));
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

export function deleteTag(
  name: string | Array<string>,
  action: "delete" | "convertToGroup" = "delete",
) {
  return cleanTags(name, undefined, action);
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
  const { byName, keyFor, targetName } = indexTags(existing);
  return appendTags([], names, targetName).map((name): Transaction => {
    const row = byName.get(keyFor(name));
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
