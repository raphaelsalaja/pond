import { describe, expect, it } from "vitest";
import { createNoteEditor } from "../note-extension";
import {
  $canonicalBlockKeys,
  $selectCanonicalBlockKeys,
  $selectedCanonicalBlockKeys,
} from "./blocks";

describe("note block selection model", () => {
  it("exposes nested list items without selecting structural wrappers", () => {
    const editor = createNoteEditor("- one\n  - nested\n- two");
    const keys = editor.read(() => $canonicalBlockKeys());
    expect(keys).toHaveLength(3);
  });

  it("keeps collapsible content inside its atomic container", () => {
    const editor = createNoteEditor(
      "Before\n\n:::collapse\nTitle\n\nHidden paragraph\n:::\n\nAfter",
    );
    const keys = editor.read(() => $canonicalBlockKeys());
    expect(keys).toHaveLength(3);
  });

  it("stores selections in canonical document order", () => {
    const editor = createNoteEditor("First\n\nSecond\n\nThird");
    const keys = editor.read(() => $canonicalBlockKeys());
    expect(keys).toHaveLength(3);
    const first = keys.at(0);
    const second = keys.at(1);
    if (!first || !second) throw new Error("Missing fixture blocks");
    editor.update(
      () => {
        $selectCanonicalBlockKeys([second, first]);
      },
      { discrete: true },
    );
    editor.read(() => {
      expect($selectedCanonicalBlockKeys()).toEqual([first, second]);
    });
  });

  it("clears selection when no canonical keys remain", () => {
    const editor = createNoteEditor("First");
    const keys = editor.read(() => $canonicalBlockKeys());
    editor.update(
      () => {
        $selectCanonicalBlockKeys(keys);
      },
      { discrete: true },
    );
    editor.update(
      () => {
        expect($selectCanonicalBlockKeys([])).toBe(false);
      },
      { discrete: true },
    );
    editor.read(() => {
      expect($selectedCanonicalBlockKeys()).toEqual([]);
    });
  });
});
