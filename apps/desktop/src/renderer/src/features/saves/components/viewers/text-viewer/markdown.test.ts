import { $isLinkNode } from "@lexical/link";
import { $insertNodeToNearestRoot } from "@lexical/utils";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  INDENT_CONTENT_COMMAND,
} from "lexical";
import { describe, expect, it } from "vitest";
import { $applyNoteBlock } from "./commands";
import { markdownFromEditor } from "./markdown";
import { createNoteEditor } from "./note-extension";
import { $createSaveEmbedNode, $isSaveEmbedNode } from "./save-embed";
import { $createYouTubeNode, parseYouTubeId } from "./youtube-node";

function editorWith(markdown: string) {
  return createNoteEditor(markdown);
}

describe("note markdown", () => {
  it("round-trips headings, lists, quote, and inline format", () => {
    const source = [
      "# Title",
      "",
      "A **bold** and *italic* line with ~~strike~~ and `code`.",
      "",
      "- one",
      "- two",
      "",
      "1. first",
      "",
      "> quoted",
    ].join("\n");
    const editor = editorWith(source);
    expect(markdownFromEditor(editor)).toContain("# Title");
    expect(markdownFromEditor(editor)).toContain("**bold**");
    expect(markdownFromEditor(editor)).toContain("*italic*");
    expect(markdownFromEditor(editor)).toContain("~~strike~~");
    expect(markdownFromEditor(editor)).toContain("`code`");
    expect(markdownFromEditor(editor)).toContain("- one");
    expect(markdownFromEditor(editor)).toContain("1. first");
    expect(markdownFromEditor(editor)).toContain("> quoted");
  });

  it("applies heading blocks from the command helper", () => {
    const editor = createNoteEditor();
    editor.update(
      () => {
        const text = $createTextNode("Hello");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
        text.select(0, 5);
        $applyNoteBlock("h1");
      },
      { discrete: true },
    );
    expect(markdownFromEditor(editor)).toMatch(/^# Hello/m);
  });

  it("applies inline format commands used by the bubble and shortcuts", () => {
    const editor = createNoteEditor();
    editor.update(
      () => {
        const text = $createTextNode("Hello");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
        text.select(0, 5);
        text.toggleFormat("bold");
        text.toggleFormat("italic");
        text.toggleFormat("strikethrough");
        text.toggleFormat("underline");
        text.toggleFormat("code");
      },
      { discrete: true },
    );
    const markdown = markdownFromEditor(editor);
    expect(markdown).toContain("**");
    expect(markdown).toContain("~~");
    expect(markdown).toContain("++");
    expect(markdown).toContain("`");
  });

  it("round-trips a collapsible section", () => {
    const source = [":::collapse", "Notes", "", "Hidden paragraph", ":::"].join(
      "\n",
    );
    const editor = editorWith(source);
    expect(markdownFromEditor(editor)).toContain(":::collapse");
    expect(markdownFromEditor(editor)).toContain("Notes");
    expect(markdownFromEditor(editor)).toContain("Hidden paragraph");
  });

  it("inserts a collapsible section from the command helper", () => {
    const editor = createNoteEditor();
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        $getRoot().clear();
        $getRoot().append(paragraph);
        paragraph.selectEnd();
        $applyNoteBlock("collapse");
      },
      { discrete: true },
    );
    expect(markdownFromEditor(editor)).toContain(":::collapse");
  });

  it("round-trips underline markers", () => {
    const editor = editorWith("A ++marked++ word");
    expect(markdownFromEditor(editor)).toContain("++marked++");
  });

  it("turns a typed URL into an autolink", () => {
    const editor = createNoteEditor();
    editor.update(
      () => {
        const text = $createTextNode("https://pond.app ");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
      },
      { discrete: true },
    );
    editor.getEditorState().read(() => {
      const hasLink = $getRoot()
        .getAllTextNodes()
        .some((node) => $isLinkNode(node.getParent()));
      expect(hasLink).toBe(true);
    });
  });

  it("indents a list item with Tab", () => {
    const editor = editorWith("- one\n- two");
    editor.update(
      () => {
        const text = $getRoot().getLastDescendant();
        text?.selectEnd();
      },
      { discrete: true },
    );
    editor.dispatchCommand(INDENT_CONTENT_COMMAND, undefined);
    expect(markdownFromEditor(editor)).toMatch(/^\s+- two/m);
  });

  it("round-trips a local image", () => {
    const source = "![photo](file:///tmp/shot.png)";
    const editor = editorWith(source);
    expect(markdownFromEditor(editor)).toContain("file:///tmp/shot.png");
  });

  it("round-trips a YouTube watch URL as an embed", () => {
    const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    expect(parseYouTubeId(url)).toBe("dQw4w9WgXcQ");
    const editor = editorWith(url);
    expect(markdownFromEditor(editor)).toContain(url);
    const editorFromNode = createNoteEditor();
    editorFromNode.update(
      () => {
        $getRoot().clear();
        $insertNodeToNearestRoot($createYouTubeNode("dQw4w9WgXcQ"));
      },
      { discrete: true },
    );
    expect(markdownFromEditor(editorFromNode)).toContain(url);
  });

  it("inserts heading 4 and a divider from the command helper", () => {
    const editor = createNoteEditor();
    editor.update(
      () => {
        const text = $createTextNode("Small");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
        text.select(0, 5);
        $applyNoteBlock("h4");
      },
      { discrete: true },
    );
    expect(markdownFromEditor(editor)).toMatch(/^#### Small/m);
    editor.update(
      () => {
        $applyNoteBlock("hr");
      },
      { discrete: true },
    );
    expect(markdownFromEditor(editor)).toMatch(/^[-*_]{3,}$/m);
  });

  it("keeps a callout as a GitHub alert and a math block as a math fence", () => {
    const source = [
      "> [!TIP]",
      "> Save often.",
      "",
      "> plain quote",
      "",
      "```math",
      String.raw`e^{i\pi} + 1 = 0`,
      "```",
    ].join("\n");
    const editor = editorWith(source);
    const out = markdownFromEditor(editor);
    expect(out).toContain("> [!TIP]\n> Save often.");
    expect(out).toContain("> plain quote");
    expect(out).not.toContain("[!NOTE]");
    expect(out).toContain("```math\ne^{i\\pi} + 1 = 0\n```");
    expect(editor.read(() => $getRoot().getFirstChild()?.getType())).toBe(
      "callout",
    );
  });

  it("inserts a callout from the command helper", () => {
    const editor = editorWith("");
    editor.update(
      () => {
        $getRoot().selectEnd();
        $applyNoteBlock("callout");
      },
      { discrete: true },
    );
    editor.update(
      () => {
        $getRoot().getFirstChild()?.selectStart();
      },
      { discrete: true },
    );
    expect(
      editor.read(() =>
        $getRoot()
          .getChildren()
          .map((n) => n.getType()),
      ),
    ).toContain("callout");
  });

  it("keeps an @ mention of a Save as a pond link", () => {
    const source = "See [Plan](pond://item/abc123) for more.";
    const editor = editorWith(source);
    expect(
      editor.read(() =>
        $getRoot()
          .getAllTextNodes()
          .map((node) => node.getTextContent())
          .join(""),
      ),
    ).not.toContain("Plan");
    expect(markdownFromEditor(editor)).toBe(source);
  });

  it("keeps an embedded Save as a readable pond link on its own line", () => {
    const source = [
      "Before.",
      "",
      '[Moodboard](pond://item/abc123 "embed")',
      "",
      "After [Plan](pond://item/def456) inline.",
    ].join("\n");
    const editor = editorWith(source);
    expect(
      editor.read(() =>
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ),
    ).toEqual(["paragraph", "save-embed", "paragraph"]);
    expect(markdownFromEditor(editor)).toBe(source);

    const fromNode = createNoteEditor();
    fromNode.update(
      () => {
        $getRoot().clear();
        $insertNodeToNearestRoot($createSaveEmbedNode("a b", "Trip [1]"));
      },
      { discrete: true },
    );
    const written = markdownFromEditor(fromNode);
    expect(written).toBe(String.raw`[Trip \[1\]](pond://item/a%20b "embed")`);
    expect(
      editorWith(written).read(() => {
        const node = $getRoot().getFirstChild();
        return $isSaveEmbedNode(node)
          ? [node.getSaveId(), node.getTitle()]
          : null;
      }),
    ).toEqual(["a b", "Trip [1]"]);
  });

  it("keeps a Save link with another title as an inline mention", () => {
    const source = '[Plan](pond://item/abc123 "Plan")';
    const editor = editorWith(source);
    expect(editor.read(() => $getRoot().getFirstChild()?.getType())).toBe(
      "paragraph",
    );
  });
});
