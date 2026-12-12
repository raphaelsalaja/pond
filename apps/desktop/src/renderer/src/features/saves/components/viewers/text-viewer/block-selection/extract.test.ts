import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import type { NoteExtractInput } from "@shared/saves-mutation-contracts";
import { $getNodeByKey, $getRoot, $isTextNode, UNDO_COMMAND } from "lexical";
import { describe, expect, it, onTestFinished } from "vitest";
import { markdownFromEditor } from "../markdown";
import { createNoteEditor } from "../note-extension";
import { $canonicalBlockKeys } from "./blocks";
import { markdownFragmentFromBlocks } from "./copy-markdown";
import {
  $removeBlocks,
  extractBlocks,
  noteFragmentFromBlocks,
} from "./extract";
import type { ExtractDeps } from "./extract";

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

function keysForText(editor: NoteEditor, texts: Array<string>): Array<string> {
  return texts.map((text) => keyForText(editor, text));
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

function keyForInnerText(editor: NoteEditor, text: string): string {
  return editor.read(() => {
    const node = $getRoot()
      .getAllTextNodes()
      .find((candidate) => candidate.getTextContent() === text);
    const parent = $isTextNode(node) ? node.getParent() : null;
    if (!parent) throw new Error(`Missing inner text ${text}`);
    return parent.getKey();
  });
}

function remove(editor: NoteEditor, keys: Iterable<string>): number {
  let count = 0;
  editor.update(
    () => {
      count = $removeBlocks(keys);
    },
    { discrete: true },
  );
  return count;
}

/** What a move leaves: the fragment it copies, and the source without it. */
function split(source: string, pick: (editor: NoteEditor) => Array<string>) {
  const editor = createNoteEditor(source);
  const keys = pick(editor);
  const moved = markdownFragmentFromBlocks(editor, keys);
  remove(editor, keys);
  return { moved, left: markdownFromEditor(editor) };
}

describe("extracting note blocks", () => {
  it("moves contiguous paragraphs and leaves the rest in order", () => {
    expect(
      split("First\n\nSecond\n\nThird", (editor) =>
        keysForText(editor, ["First", "Second"]),
      ),
    ).toEqual({ moved: "First\n\nSecond", left: "Third" });
  });

  it("moves non-contiguous blocks in document order, whatever order they were picked in", () => {
    expect(
      split("One\n\nTwo\n\nThree\n\nFour", (editor) =>
        keysForText(editor, ["Four", "Two"]),
      ),
    ).toEqual({ moved: "Two\n\nFour", left: "One\n\nThree" });
  });

  it("takes a parent list item's nested wrapper chain with it", () => {
    expect(
      split("- one\n  - nested\n    - deep\n- two", (editor) => [
        keyForText(editor, "one"),
      ]),
    ).toEqual({ moved: "- one\n  - nested\n    - deep", left: "- two" });
  });

  it("outdents a nested item it moves alone and leaves the list valid", () => {
    expect(
      split("- one\n  - nested\n    - deep\n- two", (editor) => [
        keyForText(editor, "nested"),
      ]),
    ).toEqual({ moved: "- nested\n  - deep", left: "- one\n- two" });
  });

  it("keeps a nested item's siblings at their depth and in order", () => {
    expect(
      split("- parent\n  - a\n  - b\n  - c", (editor) => [
        keyForText(editor, "b"),
      ]),
    ).toEqual({ moved: "- b", left: "- parent\n  - a\n  - c" });
  });

  it("never merges the nested lists around an item it removes", () => {
    expect(
      split("- a\n  - a1\n- x\n  - x1\n- y\n  - y1", (editor) => [
        keyForText(editor, "x"),
      ]),
    ).toEqual({ moved: "- x\n  - x1", left: "- a\n  - a1\n- y\n  - y1" });
  });

  it("removes a parent and its descendants once when both are selected", () => {
    const source = "- one\n  - nested\n    - deep\n- two";
    const editor = createNoteEditor(source);
    const keys = keysForText(editor, ["deep", "one", "nested"]);
    expect(markdownFragmentFromBlocks(editor, keys)).toBe(
      "- one\n  - nested\n    - deep",
    );
    expect(remove(editor, keys)).toBe(1);
    expect(markdownFromEditor(editor)).toBe("- two");
  });

  it("drops a list that loses every item", () => {
    expect(
      split("Before\n\n- a\n- b\n\nAfter", (editor) =>
        keysForText(editor, ["a", "b"]),
      ),
    ).toEqual({ moved: "- a\n- b", left: "Before\n\nAfter" });
  });

  it("moves atomic callouts and collapsible sections whole", () => {
    expect(
      split(
        "Keep\n\n> [!TIP]\n> Save **often**.\n\n:::collapse\nTitle\n\nHidden **body**\n:::",
        (editor) => [
          keyForType(editor, "callout"),
          keyForType(editor, "collapsible-container"),
        ],
      ),
    ).toEqual({
      moved:
        "> [!TIP]\n> Save **often**.\n\n:::collapse\nTitle\n\nHidden **body**\n:::",
      left: "Keep",
    });
  });

  it("moves one physical block out of a collapsible and keeps the section", () => {
    expect(
      split(":::collapse\nTitle\n\nInner one\n\nInner two\n:::", (editor) => [
        keyForInnerText(editor, "Inner one"),
      ]),
    ).toEqual({
      moved: "Inner one",
      left: ":::collapse\nTitle\n\nInner two\n:::",
    });
    const emptied = createNoteEditor(":::collapse\nTitle\n\nOnly\n:::");
    remove(emptied, [keyForInnerText(emptied, "Only")]);
    expect(markdownFromEditor(emptied)).toBe(":::collapse\nTitle\n:::");
    emptied.read(() => {
      expect($getRoot().getTextContent()).toBe("Title\n\n");
    });
  });

  it("leaves an empty paragraph when every block moves", () => {
    const editor = createNoteEditor("Only\n\n- item");
    remove(editor, keysForText(editor, ["Only", "item"]));
    expect(markdownFromEditor(editor)).toBe("");
    editor.read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph"]);
    });
  });

  it("puts every removed block back in one undo step", () => {
    const source = "One\n\n- a\n  - a1\n- b\n\nTwo";
    const editor = createNoteEditor(source);
    const history = createEmptyHistoryState();
    onTestFinished(registerHistory(editor, history, 400));
    history.current = { editor, editorState: editor.getEditorState() };
    remove(editor, keysForText(editor, ["One", "a", "Two"]));
    expect(markdownFromEditor(editor)).toBe("- b");
    editor.dispatchCommand(UNDO_COMMAND, undefined);
    expect(markdownFromEditor(editor)).toBe(source);
  });
});

describe("note fragments for a new Note", () => {
  it("stands in a token for each note-relative image and file, once per link", () => {
    const editor = createNoteEditor(
      [
        "![shot](Pasted%20Image.png)",
        "Again ![shot](Pasted%20Image.png) and [spec.pdf](./assets/spec.pdf)",
        "> [!NOTE]\n> ![inside](inside.png)",
        ":::collapse\nTitle\n\n![hidden](hidden.png)\n:::",
      ].join("\n\n"),
    );
    const keys = editor.read(() => $canonicalBlockKeys());

    const fragment = noteFragmentFromBlocks(editor, keys, "n");

    expect(fragment.assets).toEqual([
      {
        token: "pond-extract-n-0",
        href: "Pasted%20Image.png",
        path: "Pasted Image.png",
      },
      {
        token: "pond-extract-n-1",
        href: "./assets/spec.pdf",
        path: "assets/spec.pdf",
      },
      { token: "pond-extract-n-2", href: "inside.png", path: "inside.png" },
      { token: "pond-extract-n-3", href: "hidden.png", path: "hidden.png" },
    ]);
    expect(fragment.markdown).toBe(
      [
        "![shot](pond-extract-n-0)",
        "Again ![shot](pond-extract-n-0) and [spec.pdf](pond-extract-n-1)",
        "> [!NOTE]\n> ![inside](pond-extract-n-2)",
        ":::collapse\nTitle\n\n![hidden](pond-extract-n-3)\n:::",
      ].join("\n\n"),
    );
    expect(markdownFromEditor(editor)).toContain("![shot](Pasted%20Image.png)");
  });

  it("leaves web, file:, Save and YouTube links as they are", () => {
    const source = [
      "![remote](https://example.com/a.png)",
      "[local](file:///Users/me/a.pdf)",
      "See [Plan](pond://item/abc123)",
      '[Moodboard](pond://item/abc123 "embed")',
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    ].join("\n\n");
    const editor = createNoteEditor(source);
    const keys = editor.read(() => $canonicalBlockKeys());

    const fragment = noteFragmentFromBlocks(editor, keys, "n");

    expect(fragment.assets).toEqual([]);
    expect(fragment.markdown).toBe(markdownFragmentFromBlocks(editor, keys));
  });
});

/** Stands in for the Note's write and the main process, counting what the move asked of them. */
function deps(overrides: Partial<ExtractDeps> = {}) {
  const calls = { flush: 0, extract: new Array<NoteExtractInput>() };
  const flush = overrides.flush ?? (async () => true);
  const extract: ExtractDeps["extract"] =
    overrides.extract ?? (async () => ({ ok: true, id: "target" }));
  const run: ExtractDeps = {
    flush: async () => {
      calls.flush += 1;
      return flush();
    },
    extract: async (input) => {
      calls.extract.push(input);
      return extract(input);
    },
  };
  return { calls, run };
}

describe("moving blocks into a new Note", () => {
  it("writes the new Note before the blocks leave the source", async () => {
    const editor = createNoteEditor("Keep\n\n- move\n  - child\n\nAlso keep");
    const keys = [keyForText(editor, "move")];
    const order: Array<string> = [];
    const { run } = deps({
      flush: async () => {
        order.push(`flush:${markdownFromEditor(editor)}`);
        return true;
      },
      extract: async (input) => {
        order.push(`extract:${input.markdown}`);
        expect(editor.isEditable()).toBe(false);
        expect(markdownFromEditor(editor)).toContain("move");
        return { ok: true, id: "target" };
      },
    });

    const outcome = await extractBlocks(editor, "source", keys, run);

    expect(outcome).toEqual({ kind: "moved", id: "target", count: 1 });
    expect(order).toEqual([
      "flush:Keep\n\n- move\n  - child\n\nAlso keep",
      "extract:- move\n  - child",
      "flush:Keep\n\nAlso keep",
    ]);
    expect(editor.isEditable()).toBe(true);
  });

  it("leaves the source untouched when the new Note can't be written", async () => {
    const source = "Keep\n\nMove ![shot](Shot.png)";
    const editor = createNoteEditor(source);
    const { calls, run } = deps({
      extract: async () => ({
        ok: false,
        error: "Couldn't make the new Note. Nothing was moved.",
      }),
    });

    const outcome = await extractBlocks(
      editor,
      "source",
      [keyForText(editor, "Move ")],
      run,
    );

    expect(outcome).toEqual({
      kind: "failed",
      error: "Couldn't make the new Note. Nothing was moved.",
    });
    expect(markdownFromEditor(editor)).toBe(source);
    expect(calls.flush).toBe(1);
    expect(editor.isEditable()).toBe(true);
  });

  it("leaves the source untouched when the request itself fails", async () => {
    const editor = createNoteEditor("Keep\n\nMove");
    const outcome = await extractBlocks(
      editor,
      "source",
      [keyForText(editor, "Move")],
      deps({ extract: () => Promise.reject(new Error("offline")) }).run,
    );
    expect(outcome.kind).toBe("failed");
    expect(markdownFromEditor(editor)).toBe("Keep\n\nMove");
  });

  it("makes no Note when the source's own text can't be saved first", async () => {
    const editor = createNoteEditor("Keep\n\nMove");
    const { calls, run } = deps({ flush: async () => false });
    const outcome = await extractBlocks(
      editor,
      "source",
      [keyForText(editor, "Move")],
      run,
    );
    expect(outcome).toEqual({
      kind: "failed",
      error: "Couldn't save this Note first. Nothing was moved.",
    });
    expect(calls.extract).toEqual([]);
    expect(markdownFromEditor(editor)).toBe("Keep\n\nMove");
  });

  it("says the blocks were only copied when the source's write fails after", async () => {
    const editor = createNoteEditor("Keep\n\nMove");
    let flushes = 0;
    const outcome = await extractBlocks(
      editor,
      "source",
      [keyForText(editor, "Move")],
      deps({
        flush: async () => {
          flushes += 1;
          return flushes === 1;
        },
      }).run,
    );
    expect(outcome).toEqual({ kind: "copied", id: "target" });
  });

  it("keeps a read-only editor read-only", async () => {
    const editor = createNoteEditor("Keep\n\nMove");
    editor.setEditable(false);
    await extractBlocks(
      editor,
      "source",
      [keyForText(editor, "Move")],
      deps().run,
    );
    expect(editor.isEditable()).toBe(false);
  });
});
