import type { ExploreLayout } from "@shared/explore-layout";
import type {
  MemoryView,
  MemoryViewEntityType,
  MemoryViewUnit,
} from "@shared/memory-view";

/** Cards in one row of a memory's Saves before they wrap. */
const ROW_CARDS = 8;

export interface MemoryMap {
  layout: ExploreLayout;
  /** The memory each card belongs to, by card index. */
  cardUnits: ReadonlyArray<string>;
  /** The first and last card of each memory's first row, for flying the camera to it. */
  focusCards: ReadonlyMap<string, readonly [number, number]>;
}

/**
 * The Explore map for the memory view: each memory's live Saves in a block of
 * rows, memories in list order with an empty row between them. A Save two
 * memories cite appears in both blocks.
 */
export function memoryMap(
  view: Pick<MemoryView, "saves">,
  units: ReadonlyArray<Pick<MemoryViewUnit, "id" | "saves">>,
): MemoryMap {
  const live = new Set(view.saves.map((save) => save.id));
  const ids: Array<string> = [];
  const cols: Array<number> = [];
  const rows: Array<number> = [];
  const cardUnits: Array<string> = [];
  const focusCards = new Map<string, readonly [number, number]>();
  let row = 0;
  for (const unit of units) {
    const cited = unit.saves.filter((id) => live.has(id));
    if (!cited.length) continue;
    focusCards.set(unit.id, [
      ids.length,
      ids.length + Math.min(cited.length, ROW_CARDS) - 1,
    ]);
    cited.forEach((id, index) => {
      ids.push(id);
      cols.push(index % ROW_CARDS);
      rows.push(row + Math.floor(index / ROW_CARDS));
      cardUnits.push(unit.id);
    });
    row += Math.ceil(cited.length / ROW_CARDS) + 1;
  }
  return {
    layout: {
      scope: "memory",
      version: "memory-1",
      ids,
      cols: Int32Array.from(cols),
      rows: Int32Array.from(rows),
      aspects: new Float32Array(ids.length),
      colors: new Int32Array(ids.length).fill(-1),
      waiting: 0,
      arranging: false,
      placing: false,
    },
    cardUnits,
    focusCards,
  };
}

export type MemoryStatus =
  | "active"
  | "confirmed"
  | "stale"
  | "merged"
  | "forgotten";

export function memoryStatus(
  unit: Pick<
    MemoryViewUnit,
    "confirmedAt" | "staleAt" | "forgottenAt" | "mergedInto"
  >,
): MemoryStatus {
  if (unit.forgottenAt) return "forgotten";
  if (unit.mergedInto) return "merged";
  if (unit.staleAt) return "stale";
  return unit.confirmedAt ? "confirmed" : "active";
}

/** Retired memories stay in their files but out of recall: stale, merged or forgotten. */
export function isRetiredMemory(
  unit: Parameters<typeof memoryStatus>[0],
): boolean {
  const status = memoryStatus(unit);
  return status === "stale" || status === "merged" || status === "forgotten";
}

const KIND_LABELS: Record<MemoryViewUnit["kind"], string> = {
  context: "Context",
  directive: "Rule",
  preference: "Preference",
  project_status: "Project Status",
  world: "Fact",
  experience: "Experience",
  observation: "Observation",
  entity: "Entity",
};

const ENTITY_LABELS: Record<MemoryViewEntityType, string> = {
  person: "Person",
  project: "Project",
  place: "Place",
  tool: "Tool",
};

/** A memory's kind in words; an entity says what it names. */
export function memoryKindLabel(
  unit: Pick<MemoryViewUnit, "kind" | "entityType">,
): string {
  return unit.kind === "entity" && unit.entityType
    ? ENTITY_LABELS[unit.entityType]
    : KIND_LABELS[unit.kind];
}

/** The longest first line a memory without a heading is listed by. */
const LABEL_CHARS = 120;

/**
 * What a memory is listed as: its heading, or for one without, such as a fact
 * a fish learned, its first line rather than the id in its file name.
 */
export function memoryLabel(
  unit: Pick<MemoryViewUnit, "title" | "path" | "body">,
): string {
  const fileName = unit.path.split("/").pop()?.replace(/\.md$/i, "");
  if (unit.title !== fileName) return unit.title;
  const line = unit.body
    .split("\n")
    .map((text) => text.replace(/^#+\s*/, "").trim())
    .find(Boolean);
  if (!line) return unit.title;
  return line.length > LABEL_CHARS
    ? `${line.slice(0, LABEL_CHARS - 1).trimEnd()}…`
    : line;
}

/** How far a chain of merged entities is followed before giving up on a loop. */
const MERGE_HOPS = 10;

type Grouped = Pick<
  MemoryViewUnit,
  | "id"
  | "kind"
  | "scope"
  | "title"
  | "path"
  | "body"
  | "entities"
  | "mergedInto"
  | "forgottenAt"
>;

/** The live entity a merged one ended up in, or the entity itself. Null for a forgotten one. */
function settledEntity<T extends Grouped>(
  id: string,
  byId: ReadonlyMap<string, T>,
): T | null {
  let unit = byId.get(id);
  for (let hop = 0; unit && hop < MERGE_HOPS; hop += 1) {
    if (unit.kind !== "entity" || unit.forgottenAt) return null;
    if (!unit.mergedInto) return unit;
    unit = byId.get(unit.mergedInto);
  }
  return null;
}

export interface MemoryGroup<T> {
  key: string;
  label: string;
  /** For a group of memories about one entity, that entity's id. */
  entity: string | null;
  units: Array<T>;
}

/**
 * Memories grouped by the first entity they're about, each entity's group led
 * by the entity itself, after memories about no entity grouped by scope.
 * `all` is every unit, so a memory whose entity was merged groups under the
 * entity it was merged into.
 */
export function memoryGroups<T extends Grouped>(
  units: ReadonlyArray<T>,
  all: ReadonlyArray<T>,
): Array<MemoryGroup<T>> {
  const byId = new Map(all.map((unit) => [unit.id, unit]));
  const entityGroups = new Map<string, MemoryGroup<T>>();
  const loose: Array<T> = [];
  for (const unit of units) {
    const entity =
      unit.kind === "entity"
        ? (settledEntity(unit.id, byId) ?? unit)
        : unit.entities
            .map((id) => settledEntity(id, byId))
            .find((found) => found !== null);
    if (!entity) {
      loose.push(unit);
      continue;
    }
    const group = entityGroups.get(entity.id) ?? {
      key: `entity:${entity.id}`,
      label: memoryLabel(entity),
      entity: entity.id,
      units: [],
    };
    if (unit.id === entity.id) group.units.unshift(unit);
    else group.units.push(unit);
    entityGroups.set(entity.id, group);
  }
  return [
    ...scopeGroups(loose).map((group) => ({
      key: `scope:${group.scope}`,
      label: scopeLabel(group.scope),
      entity: null,
      units: group.units,
    })),
    ...[...entityGroups.values()].toSorted((a, b) =>
      a.label.localeCompare(b.label),
    ),
  ];
}

export interface Contradiction<T> {
  /** Both ids, so the same pair listed from either side is one row. */
  key: string;
  /** The memory that says it disagrees, usually the newer one. */
  claim: T;
  other: T;
}

/**
 * Pairs of memories in use that disagree. A pair leaves the list once the
 * person confirms one (the other is marked stale), forgets one or merges
 * them, or unlinks the disagreement.
 */
export function openContradictions<
  T extends Pick<MemoryViewUnit, "id" | "contradicts"> &
    Parameters<typeof memoryStatus>[0],
>(units: ReadonlyArray<T>): Array<Contradiction<T>> {
  const live = new Map(
    units.flatMap((unit) =>
      isRetiredMemory(unit) ? [] : [[unit.id, unit] as const],
    ),
  );
  const pairs = new Map<string, Contradiction<T>>();
  for (const claim of live.values()) {
    for (const id of claim.contradicts) {
      const other = live.get(id);
      if (!other || other.id === claim.id) continue;
      const key = [claim.id, other.id].toSorted().join(":");
      if (!pairs.has(key)) pairs.set(key, { key, claim, other });
    }
  }
  return [...pairs.values()];
}

/** Who wrote a memory last, in words. */
export function memoryActorLabel(actor: string): string {
  if (actor === "user") return "You";
  const [source, id] = actor.split(":", 2);
  if (source === "fish") return `A fish (${id ?? "unknown"})`;
  if (source === "extractor") return `Learned by a fish (${id ?? "unknown"})`;
  if (source === "mcp") return `An agent (${id ?? "unknown"})`;
  return actor;
}

/** Memories grouped by scope, global first, then by name. */
export function scopeGroups<T extends Pick<MemoryViewUnit, "scope">>(
  units: ReadonlyArray<T>,
): Array<{ scope: string; units: Array<T> }> {
  const groups = new Map<string, Array<T>>();
  for (const unit of units) {
    const group = groups.get(unit.scope) ?? [];
    group.push(unit);
    groups.set(unit.scope, group);
  }
  return [...groups]
    .toSorted(([a], [b]) =>
      a === "global" ? -1 : b === "global" ? 1 : a.localeCompare(b),
    )
    .map(([scope, grouped]) => ({ scope, units: grouped }));
}

export function scopeLabel(scope: string): string {
  if (scope === "global") return "Everywhere";
  const [kind, name] = scope.split(":", 2);
  if (kind === "project" && name) return `Project: ${name}`;
  return scope;
}
