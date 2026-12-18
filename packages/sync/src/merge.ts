import type { JsonObject, JsonValue } from "@pond/schema/json";
import { isJsonObject, isJsonValue } from "@pond/schema/json";
import { tagKey } from "@pond/schema/label-name";
import { z } from "zod";
import type { TagAliases } from "./catalog-renames";

/** A parsed JSON value. */
export type Json = JsonValue;

/** Marks a key or record one side doesn't have. */
const ABSENT = Symbol("absent");
type Slot = JsonValue | typeof ABSENT;

interface IdRecord extends JsonObject {
  id: string;
}

function isRecord(value: Slot): value is JsonObject {
  return value !== ABSENT && isJsonObject(value);
}

function isIdRecord(value: JsonValue): value is IdRecord {
  return isJsonObject(value) && typeof value.id === "string";
}

/** True for arrays whose items are all records with a unique string `id`, such as folders or saved views. */
function isIdList(value: Slot): value is Array<IdRecord> {
  if (!Array.isArray(value) || value.length === 0) return false;
  if (!value.every(isIdRecord)) return false;
  return new Set(value.map((item) => item.id)).size === value.length;
}

function slotAt(record: JsonObject, key: string): Slot {
  return Object.hasOwn(record, key) ? (record[key] ?? null) : ABSENT;
}

export function jsonEqual(a: Slot, b: Slot): boolean {
  if (a === b) return true;
  if (a === ABSENT || b === ABSENT || a === null || b === null) return false;
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => jsonEqual(item, b[index] ?? ABSENT))
    );
  }
  if (isRecord(a)) {
    if (!isRecord(b)) return false;
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => jsonEqual(slotAt(a, key), slotAt(b, key)))
    );
  }
  return false;
}

function mergeSlot(
  base: Slot,
  ours: Slot,
  theirs: Slot,
  oursWins: boolean,
): Slot {
  if (jsonEqual(ours, theirs)) return ours;
  if (jsonEqual(base, ours)) return theirs;
  if (jsonEqual(base, theirs)) return ours;
  /** An edit beats a delete, so nothing written on one device disappears because another removed it. */
  if (ours === ABSENT) return theirs;
  if (theirs === ABSENT) return ours;
  if (isRecord(ours) && isRecord(theirs)) {
    return mergeRecords(isRecord(base) ? base : {}, ours, theirs, oursWins);
  }
  if (isIdList(ours) && isIdList(theirs)) {
    return mergeIdLists(isIdList(base) ? base : [], ours, theirs, oursWins);
  }
  return oursWins ? ours : theirs;
}

function mergeRecords(
  base: JsonObject,
  ours: JsonObject,
  theirs: JsonObject,
  oursWins: boolean,
) {
  const merged: JsonObject = {};
  const keys = [
    ...Object.keys(ours),
    ...Object.keys(theirs).filter((key) => !Object.hasOwn(ours, key)),
  ];
  for (const key of keys) {
    const value = mergeSlot(
      slotAt(base, key),
      slotAt(ours, key),
      slotAt(theirs, key),
      oursWins,
    );
    if (value !== ABSENT) merged[key] = value;
  }
  return merged;
}

function mergeIdLists(
  base: Array<IdRecord>,
  ours: Array<IdRecord>,
  theirs: Array<IdRecord>,
  oursWins: boolean,
) {
  const byId = (items: Array<IdRecord>) =>
    new Map(items.map((item) => [item.id, item]));
  const baseItems = byId(base);
  const ourItems = byId(ours);
  const theirItems = byId(theirs);
  const ids = [
    ...ours.map((item) => item.id),
    ...theirs.flatMap((item) => (ourItems.has(item.id) ? [] : [item.id])),
  ];
  const merged: Array<JsonValue> = [];
  for (const id of ids) {
    const value = mergeSlot(
      baseItems.get(id) ?? ABSENT,
      ourItems.get(id) ?? ABSENT,
      theirItems.get(id) ?? ABSENT,
      oursWins,
    );
    if (value !== ABSENT) merged.push(value);
  }
  return merged;
}

/**
 * Three-way merge of two edits of one JSON document. Keys merge one by one, lists of
 * records merge by `id`, and where both sides changed the same value, `oursWins`
 * picks the side. `base` is the version both edits started from, or null when
 * they share none.
 */
export function mergeJson(
  base: JsonValue | null,
  ours: JsonValue,
  theirs: JsonValue,
  oursWins: boolean,
): JsonValue {
  const merged = mergeSlot(
    base === null ? ABSENT : base,
    ours,
    theirs,
    oursWins,
  );
  return merged === ABSENT ? ours : merged;
}

const TagNames = z.array(z.string());

export function saveTags(record: Json) {
  return isRecord(record) ? TagNames.safeParse(record.tags).data : undefined;
}

/** A tag's exact spelling, for telling apart case variants such as Motion and motion. */
export function tagSpelling(name: string) {
  return name.normalize("NFC").trim();
}

/** Compare by spelling only where one list holds two variants of a name, as `keyFor` does in a Library. */
function tagKeys(lists: Array<Array<string>>) {
  const variants = new Set<string>();
  for (const list of lists) {
    const spellings = new Map<string, string>();
    for (const name of list) {
      const key = tagKey(name);
      const seen = spellings.get(key);
      if (seen === undefined) spellings.set(key, tagSpelling(name));
      else if (seen !== tagSpelling(name)) variants.add(key);
    }
  }
  return (name: string) => {
    const key = tagKey(name);
    return variants.has(key) ? tagSpelling(name) : key;
  };
}

export function mergeSaveTags(
  prior: Json | undefined,
  left: Array<string>,
  right: Array<string>,
  tagAliases?: TagAliases,
  baseIds?: Array<string | null>,
): Array<string> | undefined {
  let before = TagNames.safeParse(prior === undefined ? [] : prior).data;
  if (!before) return undefined;
  if (tagAliases) {
    const aliases = tagAliases(before, left, right, baseIds);
    const resolve = (name: string) => aliases.get(tagKey(name)) ?? name;
    before = before.map(resolve);
    left = left.map(resolve);
    right = right.map(resolve);
  }
  if (prior !== undefined && jsonEqual(before, left)) return right;
  if (prior !== undefined && jsonEqual(before, right)) return left;

  const keyFor = tagKeys([before, left, right]);
  const tagsByName = (names: Array<string>) =>
    new Map(names.map((name) => [keyFor(name), name]));
  const original = tagsByName(before);
  const tags = tagsByName(left);
  const incoming = tagsByName(right);
  for (const key of original.keys()) {
    if (!incoming.has(key)) tags.delete(key);
  }
  for (const [key, name] of incoming) {
    if (original.has(key) && !tags.has(key)) continue;
    if (original.get(key) !== name) tags.set(key, name);
  }
  return [...tags.values()];
}

/** How merged documents are written: two-space indent and a final newline, the same on every device. */
export function formatJson(value: JsonValue): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function parseJson(text: string): JsonValue | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return isJsonValue(parsed) ? parsed : null;
}
