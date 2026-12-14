import type { NoteAppendInput } from "@shared/saves-mutation-contracts";
import { $getNodeByKey } from "lexical";
import { describe, expect, it } from "vitest";
import { markdownFromEditor } from "../markdown";
import { createNoteEditor } from "../note-extension";
import { appendBlocks } from "./append";
import type { AppendDeps } from "./append";
import { $canonicalBlockKeys } from "./blocks";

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

/** Stands in for the Note's write and the main process, keeping what the move sent. */
function deps(overrides: Partial<AppendDeps> = {}) {
  const sent: Array<NoteAppendInput> = [];
  const run: AppendDeps = {
    flush: overrides.flush ?? (async () => true),
    append: async (input) => {
      sent.push(input);
      return overrides.append
        ? overrides.append(input)
        : { ok: true, revision: "next" };
    },
  };
  return { sent, run };
}

async function move(source: string, texts: Array<string>, run?: AppendDeps) {
  const editor = createNoteEditor(source);
  const stub = deps();
  const outcome = await appendBlocks(
    editor,
    "source",
    "target",
    keysForText(editor, texts),
    run ?? stub.run,
  );
  return {
    outcome,
    sent: stub.sent.map((input) => input.markdown),
    left: markdownFromEditor(editor),
    editor,
  };
}

describe("appending blocks to an existing Note", () => {
  it("adds them to the target before they leave the source", async () => {
    const editor = createNoteEditor("Keep\n\nMove ![shot](Shot.png)\n\nAlso");
    const order: Array<string> = [];
    const { sent, run } = deps({
      flush: async () => {
        order.push(`flush:${markdownFromEditor(editor)}`);
        return true;
      },
      append: async (input) => {
        order.push(`append:${input.targetId}`);
        expect(editor.isEditable()).toBe(false);
        expect(markdownFromEditor(editor)).toContain("Move");
        return { ok: true, revision: "next" };
      },
    });

    const outcome = await appendBlocks(
      editor,
      "source",
      "target",
      keysForText(editor, ["Move "]),
      run,
    );

    expect(outcome).toEqual({ kind: "moved", count: 1 });
    expect(order).toEqual([
      "flush:Keep\n\nMove ![shot](Shot.png)\n\nAlso",
      "append:target",
      "flush:Keep\n\nAlso",
    ]);
    const [input] = sent;
    expect(input?.sourceId).toBe("source");
    expect(input?.assets).toEqual([
      { token: expect.any(String), href: "Shot.png", path: "Shot.png" },
    ]);
    expect(input?.markdown).toBe(`Move ![shot](${input?.assets[0]?.token})`);
    expect(editor.isEditable()).toBe(true);
  });

  it("sends blocks with a gap between them in document order", async () => {
    const { outcome, sent, left } = await move(
      "First\n\nSecond\n\nThird\n\nFourth",
      ["Fourth", "First", "Third"],
    );
    expect(outcome).toEqual({ kind: "moved", count: 3 });
    expect(sent).toEqual(["First\n\nThird\n\nFourth"]);
    expect(left).toBe("Second");
  });

  it("carries a list item's nested items and leaves the rest of the list whole", async () => {
    const { sent, left } = await move("- keep\n- move\n  - child\n- last", [
      "move",
    ]);
    expect(sent).toEqual(["- move\n  - child"]);
    expect(left).toBe("- keep\n- last");
  });

  it("leaves the source untouched when the target can't take the blocks", async () => {
    const source = "Keep\n\nMove";
    const { outcome, left, editor } = await move(
      source,
      ["Move"],
      deps({
        append: async () => ({
          ok: false,
          error: "Couldn't add to that Note. Nothing was moved.",
        }),
      }).run,
    );
    expect(outcome).toEqual({
      kind: "failed",
      error: "Couldn't add to that Note. Nothing was moved.",
    });
    expect(left).toBe(source);
    expect(editor.isEditable()).toBe(true);
  });

  it("leaves the source untouched when the request itself fails", async () => {
    const { outcome, left } = await move(
      "Keep\n\nMove",
      ["Move"],
      deps({ append: () => Promise.reject(new Error("offline")) }).run,
    );
    expect(outcome).toEqual({
      kind: "failed",
      error: "Couldn't add to that Note. Nothing was moved.",
    });
    expect(left).toBe("Keep\n\nMove");
  });

  it("sends nothing when the source's own text can't be saved first", async () => {
    const editor = createNoteEditor("Keep\n\nMove");
    const { sent, run } = deps({ flush: async () => false });
    const outcome = await appendBlocks(
      editor,
      "source",
      "target",
      keysForText(editor, ["Move"]),
      run,
    );
    expect(outcome.kind).toBe("failed");
    expect(sent).toEqual([]);
    expect(markdownFromEditor(editor)).toBe("Keep\n\nMove");
  });

  it("says the blocks were only copied when the source's write fails after", async () => {
    let flushes = 0;
    const { outcome } = await move(
      "Keep\n\nMove",
      ["Move"],
      deps({
        flush: async () => {
          flushes += 1;
          return flushes === 1;
        },
      }).run,
    );
    expect(outcome).toEqual({ kind: "copied" });
  });
});
