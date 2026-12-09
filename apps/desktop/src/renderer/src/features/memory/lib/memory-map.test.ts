import { describe, expect, it } from "vitest";
import {
  memoryGroups,
  memoryLabel,
  memoryMap,
  memoryStatus,
  openContradictions,
  scopeGroups,
} from "./memory-map";

const marks = {
  confirmedAt: null,
  staleAt: null,
  forgottenAt: null,
  mergedInto: null,
};

interface Grouped {
  id: string;
  kind: "world" | "entity";
  scope: string;
  title: string;
  path: string;
  body: string;
  entities: Array<string>;
  mergedInto: string | null;
  forgottenAt: string | null;
}

function grouped(id: string, fields: Partial<Grouped> = {}): Grouped {
  return {
    id,
    kind: "world",
    scope: "global",
    title: id,
    path: `${id}.md`,
    body: id,
    entities: [],
    mergedInto: null,
    forgottenAt: null,
    ...fields,
  };
}

function paired(
  id: string,
  contradicts: Array<string>,
  fields: { staleAt?: string } = {},
) {
  return { id, contradicts, ...marks, ...fields };
}

describe("memory map", () => {
  it("lays each memory's live Saves in its own block, with a row between memories", () => {
    const saves = Array.from({ length: 10 }, (_, index) => ({
      id: `s${index}`,
      title: null,
      url: null,
    }));
    const map = memoryMap({ saves }, [
      { id: "a", saves: saves.map((save) => save.id) },
      { id: "none", saves: ["deleted"] },
      { id: "b", saves: ["s1", "deleted", "s2"] },
    ]);
    expect(map.layout.ids).toEqual([
      ...saves.map((save) => save.id),
      "s1",
      "s2",
    ]);
    expect([...map.layout.cols]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 0, 1]);
    expect([...map.layout.rows]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 3, 3]);
    expect(map.cardUnits).toEqual([...Array<string>(10).fill("a"), "b", "b"]);
    expect([...map.focusCards]).toEqual([
      ["a", [0, 7]],
      ["b", [10, 11]],
    ]);
    expect([...map.layout.colors]).toEqual(Array<number>(12).fill(-1));
    expect(map.layout.arranging).toBe(false);
  });

  it("names what the person said about a memory, forgetting first", () => {
    expect(memoryStatus(marks)).toBe("active");
    expect(
      memoryStatus({ ...marks, confirmedAt: "2026-12-09T00:00:00Z" }),
    ).toBe("confirmed");
    expect(
      memoryStatus({
        ...marks,
        staleAt: "2026-12-09T00:00:00Z",
        forgottenAt: "2026-12-09T00:00:00Z",
      }),
    ).toBe("forgotten");
    expect(memoryStatus({ ...marks, mergedInto: "a" })).toBe("merged");
  });

  it("groups memories by scope, the ones that apply everywhere first", () => {
    expect(
      scopeGroups([
        { id: "1", scope: "project:pond" },
        { id: "2", scope: "global" },
        { id: "3", scope: "project:atlas" },
        { id: "4", scope: "project:pond" },
      ]).map((group) => [group.scope, group.units.map((unit) => unit.id)]),
    ).toEqual([
      ["global", ["2"]],
      ["project:atlas", ["3"]],
      ["project:pond", ["1", "4"]],
    ]);
  });

  it("groups memories under the entity they're about, following merges", () => {
    const all = [
      grouped("ada", { kind: "entity", title: "Ada Vale" }),
      grouped("a-vale", {
        kind: "entity",
        title: "A. Vale",
        mergedInto: "ada",
      }),
      grouped("gone", { kind: "entity", title: "Gone", forgottenAt: "2026" }),
      grouped("pond", { kind: "entity", title: "Pond" }),
      grouped("fact-1", { entities: ["a-vale"] }),
      grouped("fact-2", { entities: ["gone", "pond"] }),
      grouped("loose", { scope: "project:atlas" }),
      grouped("plain"),
    ];
    const live = all.filter((item) => !item.mergedInto && !item.forgottenAt);
    expect(
      memoryGroups(live, all).map((group) => [
        group.label,
        group.units.map((item) => item.id),
      ]),
    ).toEqual([
      ["Everywhere", ["plain"]],
      ["Project: atlas", ["loose"]],
      ["Ada Vale", ["ada", "fact-1"]],
      ["Pond", ["pond", "fact-2"]],
    ]);
  });

  it("pairs memories that disagree once, while both are in use", () => {
    const pairs = openContradictions([
      paired("new", ["old"]),
      paired("old", ["new"]),
      paired("claim", ["stale"]),
      paired("stale", [], { staleAt: "2026-12-09T00:00:00Z" }),
      paired("dangling", ["missing"]),
    ]);
    expect(pairs.map((pair) => [pair.claim.id, pair.other.id])).toEqual([
      ["new", "old"],
    ]);
  });

  it("lists a memory without a heading by its first line, not its file id", () => {
    expect(
      memoryLabel({
        title: "01JZ8Q4N3W5K9V2T7R6Y1M0XHB",
        path: "01JZ8Q4N3W5K9V2T7R6Y1M0XHB.md",
        body: "\nAda Vale prints her posters on a risograph.\nMore.",
      }),
    ).toBe("Ada Vale prints her posters on a risograph.");
    expect(
      memoryLabel({ title: "Context", path: "Context.md", body: "# Context" }),
    ).toBe("Context");
    expect(
      memoryLabel({
        title: "Ada Vale",
        path: "entities/ada-vale.md",
        body: "# Ada Vale",
      }),
    ).toBe("Ada Vale");
  });
});
