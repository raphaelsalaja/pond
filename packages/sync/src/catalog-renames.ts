import { isJsonObject } from "@pond/schema/json";
import { tagKey } from "@pond/schema/label-name";
import { z } from "zod";
import type { Json } from "./merge";
import { tagSpelling } from "./merge";
import type { TagRename } from "./protocol";

const Tag = z.object({ id: z.string().min(1), name: z.string() });
const Catalog = z.object({ tags: z.array(Tag) });

/** Owns a name that several tags share in different cases, such as Motion and motion. No tag ID is empty. */
const VARIANTS = "";

/** Maps each name to its tag ID, or to `VARIANTS` when only the exact spelling tells the tags apart. */
export function indexCatalog(value: Json) {
  const rows = Catalog.safeParse(value).data?.tags;
  if (!rows) return undefined;
  const names = new Map<string, string>();
  const keys = new Map<string, string>();
  const spellings = new Map<string, string>();
  for (const { id, name } of rows) {
    const key = tagKey(name);
    const spelling = tagSpelling(name);
    if (!key || names.has(id) || spellings.has(spelling)) return undefined;
    names.set(id, name);
    spellings.set(spelling, id);
    keys.set(key, keys.has(key) ? VARIANTS : id);
  }
  return { names, keys, spellings };
}

type CatalogIndex = NonNullable<ReturnType<typeof indexCatalog>>;

/** A variant such as Motion or motion is known only by its exact spelling. */
export function tagId(index: CatalogIndex, name: string) {
  const id = index.keys.get(tagKey(name));
  return id === VARIANTS ? index.spellings.get(tagSpelling(name)) : id;
}

function variantCount(index: CatalogIndex) {
  return [...index.keys.values()].filter((id) => id === VARIANTS).length;
}

export function catalogRenames(before: Json, after: Json) {
  const prior = indexCatalog(before);
  const next = indexCatalog(after);
  const renames: Array<TagRename> = [];
  if (!prior || !next) return renames;
  for (const [id, to] of next.names) {
    const from = prior.names.get(id);
    if (!from || from === to) continue;
    /** If a name changed hands, a Save storing only the name cannot identify the tag. */
    if (
      tagKey(from) !== tagKey(to) &&
      (prior.keys.has(tagKey(to)) || next.keys.has(tagKey(from)))
    )
      continue;
    renames.push({ id, from, to });
  }
  return renames;
}

/** A later star or description edit changes the catalog's timestamp without renaming the tag. */
export function resolveCatalogNames(
  merged: Json,
  ours: Json,
  theirs: Json,
  newestFirst: Array<TagRename>,
): Json {
  if (
    newestFirst.length < 2 ||
    !isJsonObject(merged) ||
    !Array.isArray(merged.tags)
  )
    return merged;
  const left = indexCatalog(ours)?.names;
  const right = indexCatalog(theirs)?.names;
  if (!left || !right) return merged;
  const changes = groupRenames(newestFirst);
  const tags = merged.tags.map((row) => {
    if (!isJsonObject(row)) return row;
    const tag = Tag.safeParse(row).data;
    if (!tag) return row;
    const a = left.get(tag.id);
    const b = right.get(tag.id);
    const group = changes.get(tag.id);
    if (!a || !b || a === b || !group) return row;
    if (!group.some(({ to }) => to === tag.name)) return row;
    const winner = group.find(({ to }) => to === a || to === b);
    return winner ? { ...row, name: winner.to } : row;
  });
  const candidate = { ...merged, tags };
  const resolved = indexCatalog(candidate);
  const before = indexCatalog(merged);
  /** Never turn two names into case variants of each other. */
  if (!resolved || (before && variantCount(resolved) > variantCount(before)))
    return merged;
  return candidate;
}

function groupRenames(changes: Array<TagRename>) {
  const groups = new Map<string, Array<TagRename>>();
  for (const change of changes) {
    const group = groups.get(change.id) ?? [];
    group.push(change);
    groups.set(change.id, group);
  }
  return groups;
}

export type TagAliases = (
  base: Array<string>,
  left: Array<string>,
  right: Array<string>,
  baseIds?: Array<string | null>,
) => Map<string, string>;

/** Index recorded names once per catalog, then look up only tags on the shared Save. */
export function catalogAliases(
  current: CatalogIndex | undefined,
  changes: Array<TagRename>,
): TagAliases | undefined {
  if (!current || !changes.length) return undefined;
  const groups = groupRenames(changes);
  const sources = new Map<string, Set<string>>();
  const aliases = new Map<string, Set<string>>();
  for (const [id, group] of groups) {
    const names = new Set<string>();
    for (const { from, to } of group) {
      const key = tagKey(from);
      const owners = sources.get(key) ?? new Set<string>();
      owners.add(id);
      sources.set(key, owners);
      names.add(key);
      names.add(tagKey(to));
    }
    aliases.set(id, names);
  }
  return (base, left, right, baseIds) => {
    const identified = new Map<string, string>();
    const lists = [base, left, right].map((list) => list.map(tagKey));
    for (const [index, original] of base.entries()) {
      const key = tagKey(original);
      const owners = sources.get(key);
      const recorded = baseIds?.length === base.length ? baseIds[index] : null;
      const id = recorded ?? (owners?.size === 1 ? [...owners][0] : undefined);
      if (!id || !aliases.get(id)?.has(key)) continue;
      if (!recorded && current.keys.has(key) && current.keys.get(key) !== id)
        continue;
      const name = current.names.get(id) ?? groups.get(id)?.[0]?.to;
      const names = aliases.get(id);
      if (!name || !names?.has(tagKey(name))) continue;
      if (
        lists.some((list) => list.filter((item) => names.has(item)).length > 1)
      )
        continue;
      if (
        ![...left, ...right].some(
          (item) => names.has(tagKey(item)) && tagKey(item) !== key,
        )
      )
        continue;
      if (
        current.keys.has(tagKey(name)) &&
        current.keys.get(tagKey(name)) !== id
      )
        continue;
      for (const alias of names) {
        if (
          recorded &&
          current.keys.has(alias) &&
          current.keys.get(alias) !== id
        )
          continue;
        identified.set(alias, name);
      }
    }
    return identified;
  };
}
