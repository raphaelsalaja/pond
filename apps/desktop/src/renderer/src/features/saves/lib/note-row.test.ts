import { describe, expect, it } from "vitest";
import { noteEditedAt, noteFirstLine } from "./note-row";

describe("noteFirstLine", () => {
  it("reads the first line of text without Markdown marks", () => {
    expect(
      noteFirstLine("\n\n- [ ] **Ship** the [list](https://pond.so)\nMore"),
    ).toBe("Ship the list");
    expect(noteFirstLine("> Quoted `code`")).toBe("Quoted code");
    expect(noteFirstLine("See [[Plans|the plan]] and [[Ideas]]")).toBe(
      "See the plan and Ideas",
    );
  });

  it("skips a heading that repeats the title, rules and fenced code", () => {
    expect(
      noteFirstLine(
        "# Groceries\n\n---\n```\nconst x = 1;\n```\nEggs",
        "Groceries",
      ),
    ).toBe("Eggs");
    expect(noteFirstLine("## Monday", "Week")).toBe("Monday");
  });

  it("is empty for a Note with no text", () => {
    expect(noteFirstLine(null)).toBe("");
    expect(noteFirstLine("   \n\n")).toBe("");
  });
});

describe("noteEditedAt", () => {
  it("falls back to when the Note was made until its first edit", () => {
    expect(noteEditedAt({ editedAt: null, createdAt: 10 })).toBe(10);
    expect(noteEditedAt({ editedAt: undefined, createdAt: 10 })).toBe(10);
    expect(noteEditedAt({ editedAt: 20, createdAt: 10 })).toBe(20);
  });
});
