import { $getNodeByKey, $getRoot, $isTextNode } from "lexical";
import { describe, expect, it } from "vitest";
import { markdownFromEditor } from "../markdown";
import { createNoteEditor } from "../note-extension";
import { $canonicalBlockKeys, $selectCanonicalBlockKeys } from "./blocks";
import { markdownFragmentFromBlocks } from "./copy-markdown";

type NoteEditor = ReturnType<typeof createNoteEditor>;

function keyForText(editor: NoteEditor, text: string): string {
  return editor.read(() => {
    const key = $canonicalBlockKeys().find((candidate) =>
      $getNodeByKey(candidate)?.getTextContent().includes(text),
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

describe("note block copy markdown", () => {
  it("copies non-contiguous paragraphs in document order", () => {
    const editor = createNoteEditor("First\n\nSecond\n\nThird");
    const first = keyForText(editor, "First");
    const third = keyForText(editor, "Third");
    expect(markdownFragmentFromBlocks(editor, [third, first])).toBe(
      "First\n\nThird",
    );
  });

  it("carries nested list descendants with their parent item", () => {
    const editor = createNoteEditor("- one\n  - nested\n    - deep\n- two");
    expect(
      markdownFragmentFromBlocks(editor, [keyForText(editor, "one")]),
    ).toBe("- one\n  - nested\n    - deep");
  });

  it("outdents an independently copied nested item into valid Markdown", () => {
    const editor = createNoteEditor("- one\n  - nested\n    - deep\n- two");
    expect(
      markdownFragmentFromBlocks(editor, [keyForText(editor, "nested")]),
    ).toBe("- nested\n  - deep");
    expect(
      markdownFragmentFromBlocks(editor, [keyForText(editor, "deep")]),
    ).toBe("- deep");
  });

  it("deduplicates ancestor and descendant list selections", () => {
    const editor = createNoteEditor("- one\n  - nested\n    - deep\n- two");
    const keys = ["one", "nested", "deep"].map((text) =>
      keyForText(editor, text),
    );
    expect(markdownFragmentFromBlocks(editor, keys)).toBe(
      "- one\n  - nested\n    - deep",
    );
  });

  it("copies list and non-list blocks as one ordered fragment", () => {
    const editor = createNoteEditor("- one\n  - nested\n- two\n\nAfter");
    const keys = [keyForText(editor, "one"), keyForText(editor, "After")];
    expect(markdownFragmentFromBlocks(editor, keys)).toBe(
      "- one\n  - nested\n\nAfter",
    );
  });

  it("copies code blocks", () => {
    const editor = createNoteEditor("```ts\nconst answer = 42\n```");
    expect(
      markdownFragmentFromBlocks(editor, [keyForType(editor, "code")]),
    ).toBe("```ts\nconst answer = 42\n```");
  });

  it("preserves mixed nested list types under a copied parent", () => {
    const editor = createNoteEditor("- one\n  - bullet\n  1. number\n- two");
    expect(
      markdownFragmentFromBlocks(editor, [keyForText(editor, "one")]),
    ).toBe("- one\n  - bullet\n  1. number");
  });

  it("copies task list state", () => {
    const editor = createNoteEditor("- [ ] task\n- [x] done");
    const keys = [keyForText(editor, "task"), keyForText(editor, "done")];
    expect(markdownFragmentFromBlocks(editor, keys)).toBe(
      "- [ ] task\n- [x] done",
    );
  });

  it("copies atomic callouts and collapsible sections whole", () => {
    const collapse = createNoteEditor(
      ":::collapse\nTitle\n\nHidden **body**\n:::",
    );
    expect(
      markdownFragmentFromBlocks(collapse, [
        keyForType(collapse, "collapsible-container"),
      ]),
    ).toBe(":::collapse\nTitle\n\nHidden **body**\n:::");

    const callout = createNoteEditor("> [!TIP]\n> Save **often**.");
    expect(
      markdownFragmentFromBlocks(callout, [keyForType(callout, "callout")]),
    ).toBe("> [!TIP]\n> Save **often**.");
  });

  it("copies a physical single block inside an atomic container", () => {
    const editor = createNoteEditor(":::collapse\nTitle\n\nHidden body\n:::");
    expect(
      markdownFragmentFromBlocks(editor, [
        keyForInnerText(editor, "Hidden body"),
      ]),
    ).toBe("Hidden body");
  });

  it("preserves note-relative image and file Markdown", () => {
    const image = createNoteEditor("![photo](assets/pic.png)");
    expect(markdownFragmentFromBlocks(image, [onlyCanonicalKey(image)])).toBe(
      "![photo](assets/pic.png)",
    );

    const files = createNoteEditor(
      "See [Plan](pond://item/abc123) and [spec.pdf](./assets/spec.pdf).",
    );
    expect(
      markdownFragmentFromBlocks(files, [keyForText(files, "See Plan")]),
    ).toBe("See [Plan](pond://item/abc123) and [spec.pdf](./assets/spec.pdf).");
  });

  it("copies Save embeds, YouTube embeds, and tables with existing note Markdown semantics", () => {
    const saveEmbedSource = '[Moodboard](pond://item/abc123 "embed")';
    const saveEmbed = createNoteEditor(saveEmbedSource);
    expect(
      markdownFragmentFromBlocks(saveEmbed, [
        keyForType(saveEmbed, "save-embed"),
      ]),
    ).toBe(saveEmbedSource);

    const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const youtube = createNoteEditor(url);
    expect(
      markdownFragmentFromBlocks(youtube, [onlyCanonicalKey(youtube)]),
    ).toBe(`<${url}>`);

    const tableSource = "| A | B |\n| - | - |\n| 1 | 2 |";
    const table = createNoteEditor(tableSource);
    expect(
      markdownFragmentFromBlocks(table, [keyForType(table, "table")]),
    ).toBe(tableSource);
  });

  it("does not mutate the note or selection", () => {
    const editor = createNoteEditor("- one\n  - nested\n- two");
    const key = keyForText(editor, "one");
    editor.update(
      () => {
        $selectCanonicalBlockKeys([key]);
      },
      { discrete: true },
    );
    const before = editor.getEditorState().toJSON();
    const markdown = markdownFromEditor(editor);
    expect(markdownFragmentFromBlocks(editor, [key])).toBe("- one\n  - nested");
    expect(editor.getEditorState().toJSON()).toEqual(before);
    expect(markdownFromEditor(editor)).toBe(markdown);
  });
});
