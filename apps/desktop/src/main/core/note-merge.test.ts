import { describe, expect, it } from "vitest";
import { mergeNoteText } from "./note-merge";

describe("mergeNoteText", () => {
  it("keeps an edit and an append apart", () => {
    expect(mergeNoteText("a", "a\n\nmine", "a\n\nF")).toBe("a\n\nmine\n\nF");
  });

  it("keeps a middle edit and a later append", () => {
    expect(
      mergeNoteText(
        "first\n\nmiddle\n\nlast",
        "first\n\nedited\n\nlast",
        "first\n\nmiddle\n\nlast\n\nappended",
      ),
    ).toBe("first\n\nedited\n\nlast\n\nappended");
  });

  it("takes the side that changed", () => {
    expect(mergeNoteText("base", "mine", "base")).toBe("mine");
    expect(mergeNoteText("base", "base", "theirs")).toBe("theirs");
  });

  it("keeps both sides of the same place instead of dropping words", () => {
    expect(mergeNoteText("base", "mine", "theirs")).toBe("mine\ntheirs");
  });

  it("merges changes that only share a prefix", () => {
    expect(mergeNoteText("same\nbase", "same\nmine", "same\ntheirs")).toBe(
      "same\nmine\ntheirs",
    );
  });

  it("merges changes that only share a suffix", () => {
    expect(mergeNoteText("base\nsame", "mine\nsame", "theirs\nsame")).toBe(
      "mine\ntheirs\nsame",
    );
  });

  it("keeps both sides wholesale when the middle is too large to compare", () => {
    const base = Array.from({ length: 4001 }, (_, index) => `b${index}`).join(
      "\n",
    );
    const mine = Array.from({ length: 4001 }, (_, index) => `m${index}`).join(
      "\n",
    );
    expect(mergeNoteText(base, mine, "theirs")).toBe(`${mine}\ntheirs`);
  });
});
