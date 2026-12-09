import type Database from "better-sqlite3";
import type { EntityMention } from "./extract";
import { entityKey, memoryEntity, memoryMarks } from "./format";
import type { MemoryUnit } from "./format";
import { listMemoryUnits } from "./memory-index";
import type { RememberInput, RememberResult } from "./memory-writer";

/** How far a chain of merged entities is followed before giving up on a loop. */
const MERGE_HOPS = 10;

function keysOf(unit: MemoryUnit): Array<string> {
  const { type, aliases } = memoryEntity(unit);
  /** An entity the person wrote without a type matches a name of any type. */
  return [unit.title, ...aliases].flatMap((name) => {
    const key = entityKey(name);
    return key ? [`${type ?? "*"}:${key}`] : [];
  });
}

/** The person, project, place or tool an entity's file is named for, as a readable path under `entities/`. */
function entityPath(name: string): string | undefined {
  const slug = entityKey(name)
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug ? `entities/${slug}.md` : undefined;
}

/**
 * The Library's `entity` units, matched by exact name or alias. Nothing
 * fuzzier counts, so two different people who share a first name stay apart;
 * the person merges what Pond can't tell is the same.
 */
export class EntityIndex {
  private readonly units = new Map<string, MemoryUnit>();
  private readonly byKey = new Map<string, string>();

  constructor(sqlite: Database.Database) {
    for (const unit of listMemoryUnits(sqlite, {
      kinds: ["entity"],
      includeRetired: true,
    })) {
      this.add(unit);
    }
  }

  add(unit: MemoryUnit): void {
    this.units.set(unit.id, unit);
    for (const key of keysOf(unit)) {
      if (!this.byKey.has(key)) this.byKey.set(key, unit.id);
    }
  }

  /** Where a merged entity ended up, or null when that chain ends in one the person forgot. */
  private settle(id: string): MemoryUnit | null {
    let unit = this.units.get(id);
    for (let hop = 0; unit && hop < MERGE_HOPS; hop += 1) {
      const marks = memoryMarks(unit);
      if (marks.forgottenAt) return null;
      if (!marks.mergedInto) return unit;
      unit = this.units.get(marks.mergedInto);
    }
    return null;
  }

  /**
   * The entity a mention names: `found` with its unit, `forgotten` when the
   * person forgot it (so it's neither linked nor made again), or `missing`.
   */
  find(
    mention: EntityMention,
  ):
    | { status: "found"; unit: MemoryUnit }
    | { status: "forgotten" }
    | { status: "missing" } {
    const name = entityKey(mention.name);
    const id =
      this.byKey.get(`${mention.type}:${name}`) ?? this.byKey.get(`*:${name}`);
    if (!id) return { status: "missing" };
    const unit = this.settle(id);
    return unit ? { status: "found", unit } : { status: "forgotten" };
  }

  /** Live entities that share a typed name or alias, oldest first in each group. */
  duplicates(): Array<Array<MemoryUnit>> {
    const live = [...this.units.values()].filter(
      (unit) => !memoryMarks(unit).forgottenAt && !memoryMarks(unit).mergedInto,
    );
    const parent = new Map(live.map((unit) => [unit.id, unit.id]));
    const root = (id: string): string => {
      let current = id;
      while (parent.get(current) !== current)
        current = parent.get(current) ?? current;
      return current;
    };
    const owner = new Map<string, string>();
    for (const unit of live) {
      if (!memoryEntity(unit).type) continue;
      for (const key of keysOf(unit)) {
        const other = owner.get(key);
        if (other) parent.set(root(unit.id), root(other));
        else owner.set(key, unit.id);
      }
    }
    const groups = new Map<string, Array<MemoryUnit>>();
    for (const unit of live) {
      const group = groups.get(root(unit.id)) ?? [];
      group.push(unit);
      groups.set(root(unit.id), group);
    }
    return [...groups.values()].flatMap((group) =>
      group.length > 1
        ? [
            group.toSorted(
              (a, b) =>
                a.recordedAt.localeCompare(b.recordedAt) ||
                a.id.localeCompare(b.id),
            ),
          ]
        : [],
    );
  }
}

export interface EntityWriter {
  libraryId: string;
  actor: string;
  remember(input: RememberInput): Promise<RememberResult>;
}

/**
 * The `entity` unit ids for a fact's mentions, writing a unit for each one
 * the Library doesn't have yet. A mention of an entity the person forgot is
 * dropped.
 */
export async function resolveEntities(
  index: EntityIndex,
  mentions: ReadonlyArray<EntityMention>,
  writer: EntityWriter,
): Promise<Array<string>> {
  const ids: Array<string> = [];
  for (const mention of mentions) {
    const found = index.find(mention);
    if (found.status === "forgotten") continue;
    if (found.status === "found") {
      ids.push(found.unit.id);
      continue;
    }
    const input: RememberInput = {
      libraryId: writer.libraryId,
      kind: "entity",
      actor: writer.actor,
      body: `# ${mention.name}\n`,
      entity: { type: mention.type, aliases: [] },
    };
    const path = entityPath(mention.name);
    /** Another entity's file may already have the readable name; then it gets an id for a name. */
    let created = path
      ? await writer.remember({ ...input, path })
      : await writer.remember(input);
    if (!created.ok && path) created = await writer.remember(input);
    if (!created.ok) continue;
    index.add(created.unit);
    ids.push(created.unit.id);
  }
  return [...new Set(ids)];
}

/** Whether a unit was written by extraction and nobody has vouched for it since. */
type Learned = (unit: MemoryUnit) => boolean;

/**
 * Merges entities that share a typed name or alias into the oldest one, as a
 * `mergedInto` mark, so facts that name either group together. Only entities
 * extraction wrote are merged away; one the person wrote or confirmed is left
 * for them to merge in the memory view.
 */
export async function mergeDuplicateEntities(
  index: EntityIndex,
  learned: Learned,
  writer: EntityWriter,
): Promise<number> {
  let merged = 0;
  for (const group of index.duplicates()) {
    const keep = group.find((unit) => !learned(unit)) ?? group[0];
    if (!keep) continue;
    for (const unit of group) {
      if (unit.id === keep.id || !learned(unit)) continue;
      const result = await writer.remember({
        libraryId: writer.libraryId,
        id: unit.id,
        actor: writer.actor,
        body: unit.body,
        marks: { mergedInto: keep.id },
      });
      if (!result.ok) continue;
      index.add(result.unit);
      merged += 1;
    }
  }
  return merged;
}
