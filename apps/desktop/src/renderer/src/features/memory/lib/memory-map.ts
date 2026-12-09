import type { ExploreLayout } from "@shared/explore-layout";
import type { MemoryView, MemoryViewUnit } from "@shared/memory-view";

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
};

export function memoryKindLabel(kind: MemoryViewUnit["kind"]): string {
  return KIND_LABELS[kind];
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
