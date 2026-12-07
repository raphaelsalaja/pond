import { describe, expect, it } from "vitest";
import { NOTE_SORTS, nextNoteSort } from "./index";

describe("Note sorts", () => {
  it("offers Last Edited, Created and Title, newest edit first", () => {
    expect(NOTE_SORTS.map((sort) => sort.label)).toEqual([
      "Last Edited",
      "Created",
      "Title",
    ]);
    expect(NOTE_SORTS[0]).toMatchObject({ key: "editedAt", dir: "desc" });
  });

  it("flips the sort in use and starts another in its own direction", () => {
    const edited = { key: "editedAt", dir: "desc" } as const;
    expect(nextNoteSort(edited, "editedAt")).toEqual({
      key: "editedAt",
      dir: "asc",
    });
    expect(nextNoteSort(edited, "title")).toEqual({ key: "title", dir: "asc" });
    expect(nextNoteSort(edited, "createdAt")).toEqual({
      key: "createdAt",
      dir: "desc",
    });
  });
});
