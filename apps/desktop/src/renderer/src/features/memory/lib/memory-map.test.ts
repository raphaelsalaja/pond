import { describe, expect, it } from "vitest";
import { memoryMap, memoryStatus, scopeGroups } from "./memory-map";

const marks = {
  confirmedAt: null,
  staleAt: null,
  forgottenAt: null,
  mergedInto: null,
};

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
});
