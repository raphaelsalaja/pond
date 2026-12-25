import { buildEditorFromExtensions } from "@lexical/extension";
import {
  $convertFromMarkdownString,
  $convertToMarkdownString,
} from "@lexical/mdast";
import {
  $getRoot,
  $isElementNode,
  $isTextNode,
  defineExtension,
  KEY_TAB_COMMAND,
} from "lexical";
import type { LexicalEditor, LexicalNode } from "lexical";
import { describe, expect, it } from "vitest";
import { markdownEditorExtension } from "./extension";

function editorWith(markdown: string) {
  return buildEditorFromExtensions(
    defineExtension({
      name: "test-note",
      dependencies: [markdownEditorExtension],
      $initialEditorState: () => {
        $convertFromMarkdownString(markdown);
      },
    }),
  );
}

function markdownOf(editor: LexicalEditor) {
  let result = "";
  editor.read(() => {
    result = $convertToMarkdownString();
  });
  return result;
}

function cursorIn(editor: LexicalEditor, text: string, offset?: number) {
  editor.update(
    () => {
      const walk = (node: LexicalNode): boolean => {
        if ($isTextNode(node) && node.getTextContent().includes(text)) {
          const at = offset ?? node.getTextContentSize();
          node.select(at, at);
          return true;
        }
        if ($isElementNode(node)) {
          for (const child of node.getChildren()) {
            if (walk(child)) return true;
          }
        }
        return false;
      };
      if (!walk($getRoot())) throw new Error(`text not found: ${text}`);
    },
    { discrete: true },
  );
}

function pressTab(editor: LexicalEditor, shiftKey = false) {
  editor.update(
    () => {
      editor.dispatchCommand(
        KEY_TAB_COMMAND,
        new KeyboardEvent("keydown", { shiftKey }),
      );
    },
    { discrete: true },
  );
}

describe("list tab indentation", () => {
  it("indents with the caret at the end of the item text", () => {
    const editor = editorWith("- alpha\n- beta");
    cursorIn(editor, "beta");
    pressTab(editor);
    expect(markdownOf(editor)).toBe("- alpha\n  - beta");
  });

  it("indents with the caret at the start of the item text", () => {
    const editor = editorWith("- alpha\n- beta");
    cursorIn(editor, "beta", 0);
    pressTab(editor);
    expect(markdownOf(editor)).toBe("- alpha\n  - beta");
  });

  it("does not insert a literal tab character mid-text", () => {
    const editor = editorWith("- alpha\n- beta");
    cursorIn(editor, "beta");
    pressTab(editor);
    expect(markdownOf(editor)).not.toContain("\t");
  });

  it("swallows Tab on the first item instead of creating a phantom parent", () => {
    const editor = editorWith("- alpha\n- beta");
    cursorIn(editor, "alpha", 0);
    pressTab(editor);
    expect(markdownOf(editor)).toBe("- alpha\n- beta");
  });

  it("swallows Tab on the first item of a nested list", () => {
    const editor = editorWith("- alpha\n  - beta\n  - gamma");
    cursorIn(editor, "beta");
    pressTab(editor);
    expect(markdownOf(editor)).toBe("- alpha\n  - beta\n  - gamma");
  });

  it("outdents a nested item on shift+tab with the caret mid-text", () => {
    const editor = editorWith("- alpha\n  - beta");
    cursorIn(editor, "beta");
    pressTab(editor, true);
    expect(markdownOf(editor)).toBe("- alpha\n- beta");
  });

  it("keeps a root-level item unchanged on shift+tab", () => {
    const editor = editorWith("- alpha\n- beta");
    cursorIn(editor, "beta");
    pressTab(editor, true);
    expect(markdownOf(editor)).toBe("- alpha\n- beta");
  });

  it("indents task list items", () => {
    const editor = editorWith("- [ ] one\n- [ ] two");
    cursorIn(editor, "two");
    pressTab(editor);
    expect(markdownOf(editor)).toBe("- [ ] one\n  - [ ] two");
  });

  it("keeps upstream behaviour outside lists", () => {
    const editor = editorWith("plain para");
    cursorIn(editor, "para");
    pressTab(editor);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("plain para\t");
  });

  it("nests deeper when the item has a sibling to nest under", () => {
    const editor = editorWith("- alpha\n  - beta\n  - gamma");
    cursorIn(editor, "gamma");
    pressTab(editor);
    expect(markdownOf(editor)).toBe("- alpha\n  - beta\n    - gamma");
  });
});
