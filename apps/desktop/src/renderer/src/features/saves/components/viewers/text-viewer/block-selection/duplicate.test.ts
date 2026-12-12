import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import { $getNodeByKey, $getRoot, $isTextNode, UNDO_COMMAND } from "lexical";
import { describe, expect, it, onTestFinished } from "vitest";
import { markdownFromEditor } from "../markdown";
import { createNoteEditor } from "../note-extension";
import {
  $canonicalBlockKeys,
  $selectCanonicalBlockKeys,
  $selectedCanonicalBlockKeys,
} from "./blocks";
import { $duplicateBlocks } from "./duplicate";

type NoteEditor = ReturnType<typeof createNoteEditor>;

function keyForText(editor: NoteEditor, text: string): string {
  return editor.read(() => {
    const key = $canonicalBlockKeys().find(
      (candidate) => $getNodeByKey(candidate)?.getTextContent() === text,
    );
    if (!key) throw new Error(`Missing block containing ${text}`);
    return key;
  });
}

function keyForType(editor: NoteEditor, type: string): string {
  return editor.read(() => {
    const key = $canonicalBlockKeys().find(
      (candidate) => $getNodeByKey(candidate)?.getType() === type,
    );
    if (!key) throw new Error(`Missing ${type} block`);
    return key;
  });
}

function onlyCanonicalKey(editor: NoteEditor): string {
  const keys = editor.read(() => $canonicalBlockKeys());
  const key = keys[0];
  if (!key || keys.length !== 1) {
    throw new Error(`Expected one canonical block, got ${keys.length}`);
  }
  return key;
}

function keyForInnerText(editor: NoteEditor, text: string): string {
  return editor.read(() => {
    const node = $getRoot()
      .getAllTextNodes()
      .find((candidate) => candidate.getTextContent().includes(text));
    const parent = $isTextNode(node) ? node.getParent() : null;
    if (!parent) throw new Error(`Missing inner text ${text}`);
    return parent.getKey();
  });
}

function duplicate(editor: NoteEditor, keys: Iterable<string>): number {
  let count = 0;
  editor.update(
    () => {
      count = $duplicateBlocks(keys);
    },
    { discrete: true },
  );
  return count;
}

describe("note block duplication", () => {
  it("duplicates a paragraph immediately after itself", () => {
    const editor = createNoteEditor("First\n\nSecond");
    expect(duplicate(editor, [keyForText(editor, "First")])).toBe(1);
    expect(markdownFromEditor(editor)).toBe("First\n\nFirst\n\nSecond");
  });

  it("duplicates a contiguous run after the whole run", () => {
    const editor = createNoteEditor("First\n\nSecond\n\nThird");
    const keys = [keyForText(editor, "First"), keyForText(editor, "Second")];
    expect(duplicate(editor, keys)).toBe(2);
    expect(markdownFromEditor(editor)).toBe(
      "First\n\nSecond\n\nFirst\n\nSecond\n\nThird",
    );
  });

  it("duplicates non-contiguous paragraphs after their own runs", () => {
    const editor = createNoteEditor("First\n\nSecond\n\nThird\n\nFourth");
    const keys = [keyForText(editor, "First"), keyForText(editor, "Third")];
    expect(duplicate(editor, keys)).toBe(2);
    expect(markdownFromEditor(editor)).toBe(
      "First\n\nFirst\n\nSecond\n\nThird\n\nThird\n\nFourth",
    );
  });

  it("selects the duplicated blocks", () => {
    const editor = createNoteEditor("First\n\nSecond");
    const first = keyForText(editor, "First");
    editor.update(
      () => {
        $selectCanonicalBlockKeys([first]);
      },
      { discrete: true },
    );
    expect(duplicate(editor, [first])).toBe(1);
    editor.read(() => {
      const copy = $getNodeByKey(first)?.getNextSibling()?.getKey();
      expect($selectedCanonicalBlockKeys()).toEqual(copy ? [copy] : []);
    });
  });

  it("carries nested list descendants with their parent at the same depth", () => {
    const editor = createNoteEditor("- one\n  - nested\n    - deep\n- two");
    expect(duplicate(editor, [keyForText(editor, "one")])).toBe(1);
    expect(markdownFromEditor(editor)).toBe(
      "- one\n  - nested\n    - deep\n- one\n  - nested\n    - deep\n- two",
    );
  });

  it("duplicates an independent nested item at its current depth", () => {
    const editor = createNoteEditor("- one\n  - nested\n    - deep\n- two");
    expect(duplicate(editor, [keyForText(editor, "nested")])).toBe(1);
    expect(markdownFromEditor(editor)).toBe(
      "- one\n  - nested\n    - deep\n  - nested\n    - deep\n- two",
    );
  });

  it("deduplicates ancestor and descendant list selections", () => {
    const editor = createNoteEditor("- one\n  - nested\n    - deep\n- two");
    const keys = ["one", "nested", "deep"].map((text) =>
      keyForText(editor, text),
    );
    expect(duplicate(editor, keys)).toBe(1);
    expect(markdownFromEditor(editor)).toBe(
      "- one\n  - nested\n    - deep\n- one\n  - nested\n    - deep\n- two",
    );
  });

  it("duplicates contiguous nested sibling items as one run", () => {
    const editor = createNoteEditor("- parent\n  - a\n  - b\n  - c");
    const keys = [keyForText(editor, "a"), keyForText(editor, "b")];
    expect(duplicate(editor, keys)).toBe(2);
    expect(markdownFromEditor(editor)).toBe(
      "- parent\n  - a\n  - b\n  - a\n  - b\n  - c",
    );
  });

  it("duplicates non-contiguous nested sibling items after their own runs", () => {
    const editor = createNoteEditor("- parent\n  - a\n  - b\n  - c");
    const keys = [keyForText(editor, "a"), keyForText(editor, "c")];
    expect(duplicate(editor, keys)).toBe(2);
    expect(markdownFromEditor(editor)).toBe(
      "- parent\n  - a\n  - a\n  - b\n  - c\n  - c",
    );
  });

  it("preserves task state in duplicated checklists", () => {
    const editor = createNoteEditor("- [ ] task\n- [x] done\n- after");
    const keys = [keyForText(editor, "task"), keyForText(editor, "done")];
    expect(duplicate(editor, keys)).toBe(2);
    expect(markdownFromEditor(editor)).toBe(
      "- [ ] task\n- [x] done\n- [ ] task\n- [x] done\n- [ ] after",
    );
  });

  it("duplicates atomic callouts and collapsible sections as deep units", () => {
    const collapseSource = ":::collapse\nTitle\n\nHidden **body**\n:::";
    const collapse = createNoteEditor(collapseSource);
    expect(
      duplicate(collapse, [keyForType(collapse, "collapsible-container")]),
    ).toBe(1);
    expect(markdownFromEditor(collapse)).toBe(
      `${collapseSource}\n\n${collapseSource}`,
    );

    const calloutSource = "> [!TIP]\n> Save **often**.";
    const callout = createNoteEditor(calloutSource);
    expect(duplicate(callout, [keyForType(callout, "callout")])).toBe(1);
    expect(markdownFromEditor(callout)).toBe(
      `${calloutSource}\n\n${calloutSource}`,
    );
  });

  it("duplicates a physical single block inside an atomic container", () => {
    const editor = createNoteEditor(":::collapse\nTitle\n\nHidden body\n:::");
    expect(duplicate(editor, [keyForInnerText(editor, "Hidden body")])).toBe(1);
    expect(markdownFromEditor(editor)).toBe(
      ":::collapse\nTitle\n\nHidden body\n\nHidden body\n:::",
    );
  });

  it("duplicates tables through node structure", () => {
    const source = "| A | B |\n| - | - |\n| 1 | 2 |";
    const editor = createNoteEditor(source);
    expect(duplicate(editor, [keyForType(editor, "table")])).toBe(1);
    expect(markdownFromEditor(editor)).toBe(`${source}\n\n${source}`);
  });

  it("duplicates images, Save embeds, and YouTube embeds through node structure", () => {
    const imageSource = "![photo](assets/pic.png)";
    const image = createNoteEditor(imageSource);
    expect(duplicate(image, [onlyCanonicalKey(image)])).toBe(1);
    expect(markdownFromEditor(image)).toBe(`${imageSource}\n\n${imageSource}`);

    const embedSource = '[Moodboard](pond://item/abc123 "embed")';
    const embed = createNoteEditor(embedSource);
    expect(duplicate(embed, [keyForType(embed, "save-embed")])).toBe(1);
    expect(markdownFromEditor(embed)).toBe(`${embedSource}\n\n${embedSource}`);

    const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const youtube = createNoteEditor(url);
    expect(duplicate(youtube, [onlyCanonicalKey(youtube)])).toBe(1);
    expect(markdownFromEditor(youtube)).toBe(`<${url}>\n\n<${url}>`);

    const inlineSource =
      "See [Plan](pond://item/abc123) and [spec.pdf](./assets/spec.pdf).";
    const inline = createNoteEditor(inlineSource);
    expect(duplicate(inline, [onlyCanonicalKey(inline)])).toBe(1);
    expect(markdownFromEditor(inline)).toBe(
      `${inlineSource}\n\n${inlineSource}`,
    );
  });

  it("keeps mixed list and paragraph duplication inside safe structural runs", () => {
    const editor = createNoteEditor("- one\n\nAfter");
    const keys = [keyForText(editor, "one"), keyForText(editor, "After")];
    expect(duplicate(editor, keys)).toBe(2);
    expect(markdownFromEditor(editor)).toBe("- one\n- one\n\nAfter\n\nAfter");
  });

  it("undoes a multi-block duplication in one step", () => {
    const source = "First\n\nSecond\n\nThird";
    const editor = createNoteEditor(source);
    const history = createEmptyHistoryState();
    onTestFinished(registerHistory(editor, history, 400));
    history.current = {
      editor,
      editorState: editor.getEditorState(),
    };
    const keys = [keyForText(editor, "First"), keyForText(editor, "Second")];
    editor.update(
      () => {
        $selectCanonicalBlockKeys(keys);
      },
      { discrete: true },
    );
    expect(duplicate(editor, keys)).toBe(2);
    expect(markdownFromEditor(editor)).not.toBe(source);
    editor.dispatchCommand(UNDO_COMMAND, undefined);
    expect(markdownFromEditor(editor)).toBe(source);
  });
});
