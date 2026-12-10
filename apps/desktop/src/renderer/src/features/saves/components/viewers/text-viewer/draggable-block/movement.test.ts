import { $isListItemNode } from "@lexical/list";
import type { ListItemNode } from "@lexical/list";
import { $getRoot, INDENT_CONTENT_COMMAND } from "lexical";
import type { LexicalEditor } from "lexical";
import { describe, expect, it } from "vitest";
import { markdownFromEditor } from "../markdown";
import { createNoteEditor } from "../note-extension";
import { $moveBlock, $moveBy } from "./movement";

function $listItemWithText(text: string): ListItemNode | null {
  for (const textNode of $getRoot().getAllTextNodes()) {
    if (textNode.getTextContent() !== text) continue;
    let current = textNode.getParent();
    while (current) {
      if ($isListItemNode(current)) return current;
      current = current.getParent();
    }
  }
  return null;
}

function listItemWithText(editor: LexicalEditor, text: string): ListItemNode {
  const item = editor.read(() => $listItemWithText(text));
  if (!item) throw new Error(`Missing list item: ${text}`);
  return item;
}

function moveBy(
  editor: LexicalEditor,
  text: string,
  direction: -1 | 1,
): boolean {
  const item = listItemWithText(editor, text);
  let moved = false;
  editor.update(
    () => {
      const latest = $listItemWithText(text);
      expect(latest?.getKey()).toBe(item.getKey());
      if (latest) moved = $moveBy(latest, direction);
    },
    { discrete: true },
  );
  return moved;
}

describe("nested list block movement", () => {
  it("does not move a nested-list parent down when it has no visible lower sibling", () => {
    const source = "- one\n  - nested";
    const editor = createNoteEditor(source);
    expect(moveBy(editor, "one", 1)).toBe(false);
    expect(markdownFromEditor(editor)).toBe(source);
  });

  it("preserves children created through interactive indentation", () => {
    const editor = createNoteEditor("- one\n- nested\n- two");
    editor.update(
      () => {
        const text = $getRoot()
          .getAllTextNodes()
          .find((node) => node.getTextContent() === "nested");
        if (!text) throw new Error("Missing item to indent");
        text.selectEnd();
      },
      { discrete: true },
    );
    editor.dispatchCommand(INDENT_CONTENT_COMMAND, undefined);
    expect(markdownFromEditor(editor)).toBe("- one\n  - nested\n- two");
    expect(moveBy(editor, "one", 1)).toBe(true);
    expect(markdownFromEditor(editor)).toBe("- two\n- one\n  - nested");
  });

  it("moves a nested-list parent and its children below the next visible sibling", () => {
    const editor = createNoteEditor("- one\n  - nested\n- two");
    expect(moveBy(editor, "one", 1)).toBe(true);
    expect(markdownFromEditor(editor)).toBe("- two\n- one\n  - nested");
  });

  it("leapfrogs the complete nested unit of the next sibling", () => {
    const editor = createNoteEditor("- one\n  - a\n- two\n  - b\n- three");
    expect(moveBy(editor, "one", 1)).toBe(true);
    expect(markdownFromEditor(editor)).toBe(
      "- two\n  - b\n- one\n  - a\n- three",
    );
  });

  it("moves a lower sibling above a nested-list parent without adopting its children", () => {
    const editor = createNoteEditor("- one\n  - nested\n- two");
    expect(moveBy(editor, "two", -1)).toBe(true);
    expect(markdownFromEditor(editor)).toBe("- two\n- one\n  - nested");
  });

  it("keeps deeper descendants with their nested parent", () => {
    const editor = createNoteEditor(
      "- parent\n  - a\n    - deep\n  - b\n- after",
    );
    expect(moveBy(editor, "a", 1)).toBe(true);
    expect(markdownFromEditor(editor)).toBe(
      "- parent\n  - b\n  - a\n    - deep\n- after",
    );
  });

  it("keeps same-level nested sibling reordering working", () => {
    const editor = createNoteEditor("- parent\n  - a\n  - b\n- after");
    expect(moveBy(editor, "a", 1)).toBe(true);
    expect(markdownFromEditor(editor)).toBe("- parent\n  - b\n  - a\n- after");
  });

  it("moves items between same-depth nested lists without leaving empty wrappers", () => {
    const editor = createNoteEditor("- one\n  - a\n- two\n  - b");
    const a = listItemWithText(editor, "a");
    const b = listItemWithText(editor, "b");
    let moved = false;
    editor.update(
      () => {
        const latestA = $listItemWithText("a");
        const latestB = $listItemWithText("b");
        expect(latestA?.getKey()).toBe(a.getKey());
        expect(latestB?.getKey()).toBe(b.getKey());
        if (latestA && latestB) moved = $moveBlock(latestA, latestB, false);
      },
      { discrete: true },
    );
    expect(moved).toBe(true);
    expect(markdownFromEditor(editor)).toBe("- one\n- two\n  - a\n  - b");
  });

  it("rejects moving a parent into its own nested descendants", () => {
    const source = "- one\n  - nested\n- two";
    const editor = createNoteEditor(source);
    const one = listItemWithText(editor, "one");
    const nested = listItemWithText(editor, "nested");
    let moved = true;
    editor.update(
      () => {
        const latestOne = $listItemWithText("one");
        const latestNested = $listItemWithText("nested");
        expect(latestOne?.getKey()).toBe(one.getKey());
        expect(latestNested?.getKey()).toBe(nested.getKey());
        if (latestOne && latestNested) {
          moved = $moveBlock(latestOne, latestNested, false);
        }
      },
      { discrete: true },
    );
    expect(moved).toBe(false);
    expect(markdownFromEditor(editor)).toBe(source);
  });

  it("rejects cross-level list movement instead of flattening the hierarchy", () => {
    const source = "- one\n  - nested\n- two";
    const editor = createNoteEditor(source);
    const nested = listItemWithText(editor, "nested");
    const two = listItemWithText(editor, "two");
    let moved = true;
    editor.update(
      () => {
        const latestNested = $listItemWithText("nested");
        const latestTwo = $listItemWithText("two");
        expect(latestNested?.getKey()).toBe(nested.getKey());
        expect(latestTwo?.getKey()).toBe(two.getKey());
        if (latestNested && latestTwo) {
          moved = $moveBlock(latestNested, latestTwo, false);
        }
      },
      { discrete: true },
    );
    expect(moved).toBe(false);
    expect(markdownFromEditor(editor)).toBe(source);
  });
});
