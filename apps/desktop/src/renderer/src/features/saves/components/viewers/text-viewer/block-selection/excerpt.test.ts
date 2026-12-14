import type { ExcerptCreateInput } from "@shared/excerpt-contracts";
import { $getNodeByKey } from "lexical";
import { describe, expect, it } from "vitest";
import { createNoteEditor } from "../note-extension";
import { $canonicalBlockKeys } from "./blocks";
import { $blockRun, excerptBlocks } from "./excerpt";
import type { ExcerptDeps } from "./excerpt";

type NoteEditor = ReturnType<typeof createNoteEditor>;

function keysForText(editor: NoteEditor, texts: Array<string>): Array<string> {
  return editor.read(() =>
    texts.map((text) => {
      const key = $canonicalBlockKeys().find(
        (candidate) => $getNodeByKey(candidate)?.getTextContent() === text,
      );
      if (!key) throw new Error(`Missing block containing ${text}`);
      return key;
    }),
  );
}

function run(source: string, texts: Array<string>) {
  const editor = createNoteEditor(source);
  const keys = keysForText(editor, texts);
  return editor.read(() => $blockRun(keys));
}

function deps(overrides: Partial<ExcerptDeps> = {}) {
  const sent: Array<ExcerptCreateInput> = [];
  const value: ExcerptDeps = {
    flush: () => Promise.resolve(true),
    create: (input) => {
      sent.push(input);
      return Promise.resolve({
        ok: false,
        error: "stub",
      });
    },
    ...overrides,
  };
  return { sent, value };
}

describe("a run of blocks for an Excerpt", () => {
  it("takes blocks next to each other and says where they start", () => {
    expect(
      run("One\n\nTwo\n\nThree\n\nFour\n\nFive", ["Two", "Three"]),
    ).toEqual({ contiguous: true, hint: 0.25 });
  });

  it("refuses blocks with a gap between them", () => {
    expect(run("One\n\nTwo\n\nThree", ["One", "Three"]).contiguous).toBe(false);
  });

  it("counts the items a selected list item carries as part of the run", () => {
    expect(
      run("- Parent\n  - Child\n- Next", ["Parent", "Next"]).contiguous,
    ).toBe(true);
  });
});

describe("making an Excerpt from blocks", () => {
  it("writes the Note first and sends the blocks as Markdown with where they start", async () => {
    const editor = createNoteEditor("Intro\n\n**Kept** words\n\nOutro");
    const keys = keysForText(editor, ["Kept words"]);
    const order: Array<string> = [];
    const { sent, value } = deps({
      flush: () => {
        order.push("flush");
        return Promise.resolve(true);
      },
    });
    const create = value.create;
    value.create = (input) => {
      order.push("create");
      return create(input);
    };

    await excerptBlocks(editor, "note-1", keys, value);

    expect(order).toEqual(["flush", "create"]);
    expect(sent).toEqual([
      { sourceId: "note-1", markdown: "**Kept** words", assets: [], hint: 0.5 },
    ]);
  });

  it("sends nothing when the blocks have a gap", async () => {
    const editor = createNoteEditor("One\n\nTwo\n\nThree");
    const { sent, value } = deps();

    const outcome = await excerptBlocks(
      editor,
      "note-1",
      keysForText(editor, ["One", "Three"]),
      value,
    );

    expect(outcome).toMatchObject({ kind: "failed" });
    expect(sent).toEqual([]);
  });

  it("sends nothing when the Note couldn't be written first", async () => {
    const editor = createNoteEditor("One");
    const { sent, value } = deps({ flush: () => Promise.resolve(false) });

    const outcome = await excerptBlocks(
      editor,
      "note-1",
      keysForText(editor, ["One"]),
      value,
    );

    expect(outcome).toEqual({
      kind: "failed",
      title: "Couldn't make an Excerpt",
      error: "Couldn't save this Note first. Try again.",
    });
    expect(sent).toEqual([]);
  });

  it("says why main refused", async () => {
    const editor = createNoteEditor("One");
    const { value } = deps();

    const outcome = await excerptBlocks(
      editor,
      "note-1",
      keysForText(editor, ["One"]),
      value,
    );

    expect(outcome).toEqual({
      kind: "failed",
      title: "Couldn't make an Excerpt",
      error: "stub",
    });
  });
});
