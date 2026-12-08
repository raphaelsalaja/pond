import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  tagGroupMembers as tagGroupMembersTable,
  tagGroups as tagGroupsTable,
  tags as tagsTable,
} from "@pond/schema/db";
import type { Tag, TagGroup } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import { and, asc, eq } from "drizzle-orm";
import log from "electron-log/main.js";
import { z } from "zod";
import type { Db } from "../db";
import { readBundleBackup, writeBundleJson } from "../lib/library-config";

const TAG_MODELS = new Set(["tag", "tag_group", "tag_group_member"]);

export function isTagModel(model: string): boolean {
  return TAG_MODELS.has(model);
}

interface WireTag {
  id: string;
  name: string;
  description: string | null;
  starred: boolean;
  archived: boolean;
  lastUsedAt: number | null;
  usageCount: number;
  createdAt: number;
}

interface WireTagGroup {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  sortOrder: number;
  collapsed: boolean;
  createdAt: number;
}

interface WireTagGroupMember {
  tagId: string;
  groupId: string;
  sortOrder: number;
}

interface TagsBundle {
  tags: Array<WireTag>;
  groups: Array<WireTagGroup>;
  members: Array<WireTagGroupMember>;
}

const StrictWireTagSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  description: z.string().nullable(),
  starred: z.boolean(),
  archived: z.boolean(),
  lastUsedAt: z.number().refine(Number.isFinite).nullable(),
  usageCount: z.number().refine(Number.isFinite),
  createdAt: z.number().refine(Number.isFinite),
});

const StrictWireTagGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  description: z.string().nullable(),
  color: z.string().nullable(),
  sortOrder: z.number().refine(Number.isFinite),
  collapsed: z.boolean(),
  createdAt: z.number().refine(Number.isFinite),
});

const StrictWireTagGroupMemberSchema = z.object({
  tagId: z.string().min(1),
  groupId: z.string().min(1),
  sortOrder: z.number().refine(Number.isFinite),
});

const StrictTagsBundleSchema = z.object({
  tags: z.array(StrictWireTagSchema),
  groups: z.array(StrictWireTagGroupSchema),
  members: z.array(StrictWireTagGroupMemberSchema),
});

const StoredInstantSchema = z
  .number()
  .refine(Number.isFinite)
  .transform((ms) => new Date(ms))
  .nullable()
  .catch(null);

const StoredTagSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullish().catch(null),
  starred: z.boolean().optional().catch(undefined),
  archived: z.boolean().optional().catch(undefined),
  lastUsedAt: StoredInstantSchema,
  usageCount: z.number().optional().catch(undefined),
  createdAt: StoredInstantSchema,
});

const StoredTagGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullish().catch(null),
  color: z.string().nullish().catch(null),
  sortOrder: z.number().optional().catch(undefined),
  collapsed: z.boolean().optional().catch(undefined),
  createdAt: StoredInstantSchema,
});

const StoredTagGroupMemberSchema = z.object({
  tagId: z.string(),
  groupId: z.string(),
  sortOrder: z.number().catch(0),
});

function storedList<T>(schema: z.ZodType<T>) {
  return z
    .array(z.unknown())
    .transform((items) =>
      items.flatMap((item) => schema.safeParse(item).data ?? []),
    )
    .optional()
    .catch(undefined);
}

const StoredTagsBundleSchema = z
  .object({
    tags: storedList(StoredTagSchema),
    groups: storedList(StoredTagGroupSchema),
    members: storedList(StoredTagGroupMemberSchema),
  })
  .catch({});

type StoredTag = z.infer<typeof StoredTagSchema>;
type StoredTagGroup = z.infer<typeof StoredTagGroupSchema>;

/** The hash of the `tags.json` text each index reflects, by path, so an index's own writes don't reload it. */
const indexedTags = new WeakMap<Db, Map<string, string>>();

function indexedTagsOf(db: Db): Map<string, string> {
  let hashes = indexedTags.get(db);
  if (!hashes) {
    hashes = new Map();
    indexedTags.set(db, hashes);
  }
  return hashes;
}

function tagsFileOf(root: string): string {
  return join(root, "tags.json");
}

const EnvelopeSchema = z.object({
  data: z.json(),
});

function hashBytes(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function readTagsBytes(file: string): { bytes: Buffer; hash: string } | null {
  try {
    const bytes = readFileSync(file);
    return {
      bytes,
      hash: hashBytes(bytes),
    };
  } catch {
    return null;
  }
}

function parseTagsEnvelope(bytes: Buffer): ParsedTagsBundle | null {
  try {
    const parsed = EnvelopeSchema.safeParse(JSON.parse(bytes.toString("utf8")));
    return parsed.success ? parseTagsBundle(parsed.data.data) : null;
  } catch {
    return null;
  }
}

/** Drops the remembered hash after a failed batch rolls `tags.json` back on disk. */
export function forgetTagsText(db: Db, root: string): void {
  indexedTagsOf(db).delete(tagsFileOf(root));
}

/** Writes the index's tags, groups and memberships to `tags.json`, in the same transaction as the change. */
export function writeTagsBundle(db: Db, root: string): void {
  const body: TagsBundle = {
    tags: db
      .select()
      .from(tagsTable)
      .orderBy(asc(tagsTable.id))
      .all()
      .map(tagToWire),
    groups: db
      .select()
      .from(tagGroupsTable)
      .orderBy(asc(tagGroupsTable.sortOrder), asc(tagGroupsTable.id))
      .all()
      .map(groupToWire),
    members: db
      .select()
      .from(tagGroupMembersTable)
      .orderBy(
        asc(tagGroupMembersTable.groupId),
        asc(tagGroupMembersTable.sortOrder),
        asc(tagGroupMembersTable.tagId),
      )
      .all(),
  };
  const file = tagsFileOf(root);
  const text = writeBundleJson(file, body);
  indexedTagsOf(db).set(file, hashBytes(text));
}

function indexHasTagRows(db: Db): boolean {
  return (
    db.select({ id: tagsTable.id }).from(tagsTable).limit(1).all().length > 0 ||
    db.select({ id: tagGroupsTable.id }).from(tagGroupsTable).limit(1).all()
      .length > 0
  );
}

/**
 * Brings the index in line with `tags.json` when a Library opens. The file is the
 * Library's copy, so tags another Mac deleted, merged or renamed leave this index too.
 * A missing file is seeded only when the index has rows to preserve, so a fresh empty
 * index never publishes an empty file ahead of an initial sync. A file that can't be
 * read falls back to the newest readable backup, which only adds what the index lacks.
 */
export function hydrateTagsBundle(
  db: Db,
  root: string,
  backupDir?: string,
): void {
  const file = tagsFileOf(root);
  const read = readTagsBytes(file);
  const bundle = read ? parseTagsEnvelope(read.bytes) : null;
  if (read && bundle) {
    applyTagsBundle(db, bundle);
    indexedTagsOf(db).set(file, read.hash);
    return;
  }
  const present = read !== null || existsSync(file);
  if (!present) {
    if (indexHasTagRows(db)) writeTagsBundle(db, root);
    return;
  }
  const recovered = backupDir
    ? readBundleBackup(
        file,
        backupDir,
        (candidate) => parseTagsBundle(candidate.data) !== null,
      )
    : null;
  const backup = recovered ? parseTagsBundle(recovered.data) : null;
  if (backup) {
    applyTagsBundle(db, { ...backup, complete: false });
    log.warn(
      "[pond tags-bundle] tags.json unreadable; added tags from a backup",
    );
    writeTagsBundle(db, root);
    return;
  }
  log.warn("[pond tags-bundle] tags.json unreadable; keeping the index");
}

/**
 * Applies a `tags.json` that changed since Pond last wrote or read it, such as one
 * synced from another Mac. Returns false when nothing new was applied; a file that is
 * still arriving and doesn't parse yet is left for the next change.
 * When `afterApply` is supplied, it runs inside the same SQLite transaction and the
 * content-hash ledger advances only after that transaction commits.
 */
export function reloadTagsBundle(
  db: Db,
  root: string,
  afterApply?: () => void,
): boolean {
  const file = tagsFileOf(root);
  const read = readTagsBytes(file);
  if (read === null || indexedTagsOf(db).get(file) === read.hash) return false;
  const bundle = parseTagsEnvelope(read.bytes);
  if (!bundle) return false;
  db.$raw.transaction(() => {
    applyTagsBundleInTx(db, bundle);
    afterApply?.();
  })();
  indexedTagsOf(db).set(file, read.hash);
  return true;
}

interface ParsedTagsBundle {
  tags: Array<WireTag>;
  groups: Array<WireTagGroup>;
  members: Array<WireTagGroupMember>;
  /** True only when the full snapshot passed strict validation with no duplicates or dangling member refs. */
  complete: boolean;
}

const RawBundleSchema = z
  .object({
    tags: z.array(z.unknown()).optional().catch(undefined),
    groups: z.array(z.unknown()).optional().catch(undefined),
    members: z.array(z.unknown()).optional().catch(undefined),
  })
  .catch({});

function parseTagsBundle(data: JsonValue): ParsedTagsBundle | null {
  const strict = StrictTagsBundleSchema.safeParse(data);
  if (strict.success) {
    const tags = uniqueByIdAndName(strict.data.tags);
    const groups = uniqueByIdAndName(strict.data.groups);
    const tagIds = new Set(tags.map((tag) => tag.id));
    const groupIds = new Set(groups.map((group) => group.id));
    const membersValid = strict.data.members.every(
      (member) => tagIds.has(member.tagId) && groupIds.has(member.groupId),
    );
    if (
      tags.length === strict.data.tags.length &&
      groups.length === strict.data.groups.length &&
      membersValid
    ) {
      return {
        tags,
        groups,
        members: strict.data.members,
        complete: true,
      };
    }
  }

  const raw = RawBundleSchema.parse(data);
  if (!raw.tags) return null;
  const bundle = StoredTagsBundleSchema.parse(data);
  const tags = uniqueByIdAndName(
    (bundle.tags ?? []).map((tag) => tagToWire(tagFromWire(tag))),
  );
  const groups = uniqueByIdAndName(
    (bundle.groups ?? []).map((group) => groupToWire(groupFromWire(group))),
  );
  const members = bundle.members ?? [];
  return {
    tags,
    groups,
    members,
    complete: false,
  };
}

function uniqueByIdAndName<T extends { id: string; name: string }>(
  rows: Array<T>,
): Array<T> {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const out: Array<T> = [];
  for (const row of rows) {
    if (seenIds.has(row.id) || seenNames.has(row.name)) continue;
    seenIds.add(row.id);
    seenNames.add(row.name);
    out.push(row);
  }
  return out;
}

function parkedName(id: string, used: Set<string>): string {
  let candidate = `\u0000rename\u0000${id}`;
  let suffix = 1;
  while (used.has(candidate)) {
    candidate = `\u0000rename\u0000${id}\u0000${suffix++}`;
  }
  used.add(candidate);
  return candidate;
}

function applyTagsBundle(db: Db, bundle: ParsedTagsBundle): void {
  db.$raw.transaction(() => applyTagsBundleInTx(db, bundle))();
}

function applyTagsBundleInTx(db: Db, bundle: ParsedTagsBundle): void {
  const tags = new Map(
    db
      .select()
      .from(tagsTable)
      .all()
      .map((tag) => [tag.id, tagToWire(tag)]),
  );
  const groups = new Map(
    db
      .select()
      .from(tagGroupsTable)
      .all()
      .map((group) => [group.id, groupToWire(group)]),
  );
  const bundleTagIds = new Set(bundle.tags.map((tag) => tag.id));
  const bundleGroupIds = new Set(bundle.groups.map((group) => group.id));

  /** Deletions and temporary rename parking go first so swapped, chained, or reused UNIQUE(name) values never collide. */
  if (bundle.complete) {
    for (const id of tags.keys()) {
      if (!bundleTagIds.has(id)) {
        db.delete(tagsTable).where(eq(tagsTable.id, id)).run();
      }
    }
    for (const id of groups.keys()) {
      if (!bundleGroupIds.has(id)) {
        db.delete(tagGroupsTable).where(eq(tagGroupsTable.id, id)).run();
      }
    }
    const usedTagNames = new Set([
      ...[...tags.values()].map((tag) => tag.name),
      ...bundle.tags.map((tag) => tag.name),
    ]);
    for (const tag of bundle.tags) {
      const existing = tags.get(tag.id);
      if (existing && existing.name !== tag.name) {
        db.update(tagsTable)
          .set({ name: parkedName(tag.id, usedTagNames) })
          .where(eq(tagsTable.id, tag.id))
          .run();
      }
    }
    const usedGroupNames = new Set([
      ...[...groups.values()].map((group) => group.name),
      ...bundle.groups.map((group) => group.name),
    ]);
    for (const group of bundle.groups) {
      const existing = groups.get(group.id);
      if (existing && existing.name !== group.name) {
        db.update(tagGroupsTable)
          .set({ name: parkedName(group.id, usedGroupNames) })
          .where(eq(tagGroupsTable.id, group.id))
          .run();
      }
    }
  }

  for (const tag of bundle.tags) {
    const existing = tags.get(tag.id);
    if (!existing) {
      const insert = db.insert(tagsTable).values(tagRow(tag));
      (bundle.complete ? insert : insert.onConflictDoNothing()).run();
    } else if (bundle.complete && !sameJson(existing, tag)) {
      const { id, ...rest } = tagRow(tag);
      db.update(tagsTable).set(rest).where(eq(tagsTable.id, id)).run();
    }
  }
  for (const group of bundle.groups) {
    const existing = groups.get(group.id);
    if (!existing) {
      const insert = db.insert(tagGroupsTable).values(groupRow(group));
      (bundle.complete ? insert : insert.onConflictDoNothing()).run();
    } else if (bundle.complete && !sameJson(existing, group)) {
      const { id, ...rest } = groupRow(group);
      db.update(tagGroupsTable)
        .set(rest)
        .where(eq(tagGroupsTable.id, id))
        .run();
    }
  }

  const tagIds = new Set(
    db
      .select({ id: tagsTable.id })
      .from(tagsTable)
      .all()
      .map((row) => row.id),
  );
  const groupIds = new Set(
    db
      .select({ id: tagGroupsTable.id })
      .from(tagGroupsTable)
      .all()
      .map((row) => row.id),
  );
  const current = db.select().from(tagGroupMembersTable).all();
  const wanted = bundle.members.filter(
    (member) => tagIds.has(member.tagId) && groupIds.has(member.groupId),
  );
  const currentKeys = new Set(current.map(memberKey));
  const wantedKeys = new Set(wanted.map(memberKey));
  if (bundle.complete) {
    for (const member of current) {
      if (wantedKeys.has(memberKey(member))) continue;
      db.delete(tagGroupMembersTable)
        .where(
          and(
            eq(tagGroupMembersTable.tagId, member.tagId),
            eq(tagGroupMembersTable.groupId, member.groupId),
          ),
        )
        .run();
    }
  }
  for (const member of wanted) {
    if (currentKeys.has(memberKey(member))) continue;
    const insert = db.insert(tagGroupMembersTable).values(member);
    if (bundle.complete) {
      insert
        .onConflictDoUpdate({
          target: [tagGroupMembersTable.tagId, tagGroupMembersTable.groupId],
          set: { sortOrder: member.sortOrder },
        })
        .run();
    } else {
      insert.onConflictDoNothing().run();
    }
  }
}

/** Sort order is part of the key, so a reordered group reads as changed. */
function memberKey(member: WireTagGroupMember): string {
  return `${member.tagId}\u0000${member.groupId}\u0000${member.sortOrder}`;
}

function tagRow(tag: WireTag): Tag {
  return {
    ...tag,
    lastUsedAt: tag.lastUsedAt === null ? null : new Date(tag.lastUsedAt),
    createdAt: new Date(tag.createdAt),
  };
}

function groupRow(group: WireTagGroup): TagGroup {
  return { ...group, createdAt: new Date(group.createdAt) };
}

function sameJson<T extends WireTag | WireTagGroup>(a: T, b: T): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function tagToWire(tag: Tag): WireTag {
  return {
    id: tag.id,
    name: tag.name,
    description: tag.description,
    starred: tag.starred,
    archived: tag.archived,
    lastUsedAt: tag.lastUsedAt ? tag.lastUsedAt.getTime() : null,
    usageCount: tag.usageCount,
    createdAt: tag.createdAt.getTime(),
  };
}

function groupToWire(group: TagGroup): WireTagGroup {
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    color: group.color,
    sortOrder: group.sortOrder,
    collapsed: group.collapsed,
    createdAt: group.createdAt.getTime(),
  };
}

function tagFromWire(tag: StoredTag): Tag {
  return {
    id: tag.id,
    name: tag.name,
    description: tag.description ?? null,
    starred: tag.starred === true,
    archived: tag.archived === true,
    lastUsedAt: tag.lastUsedAt,
    usageCount: tag.usageCount ?? 0,
    createdAt: tag.createdAt ?? new Date(),
  };
}

function groupFromWire(group: StoredTagGroup): TagGroup {
  return {
    id: group.id,
    name: group.name,
    description: group.description ?? null,
    color: group.color ?? null,
    sortOrder: group.sortOrder ?? 0,
    collapsed: group.collapsed === true,
    createdAt: group.createdAt ?? new Date(),
  };
}
