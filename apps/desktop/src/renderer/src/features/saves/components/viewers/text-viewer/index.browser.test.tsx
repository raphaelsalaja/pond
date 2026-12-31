import "@/app/effects/save-library-bridge";
import { $createHeadingNode } from "@lexical/rich-text";
import { isElement } from "@pond/ui/dom";
import {
  $createNodeSelection,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_LOW,
  FORMAT_TEXT_COMMAND,
  getNearestEditorFromDOMNode,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DOWN_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  $setSelection,
} from "lexical";
import type { LexicalEditor } from "lexical";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { CardThumb } from "@/features/saves/components/card/media";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { libraryScopedKey } from "@/shared/lib/library-scope";
import { bridge } from "@/shared/test/pond-bridge";
import {
  $canonicalBlockKeys,
  $selectCanonicalBlockKeys,
  $selectedCanonicalBlockKeys,
} from "./block-selection/blocks";
import {
  $createCollapsibleContainerNode,
  $createCollapsibleContentNode,
  $createCollapsibleTitleNode,
} from "./collapsible";
import { $createImageNode } from "./image-node";
import {
  NOTE_BODY_PLACEHOLDER,
  NOTE_TITLE_PLACEHOLDER,
  NotePreview,
  TextViewer,
} from "./index";
import { markdownFromEditor } from "./markdown";

function noteSave(partial: Partial<Save> = {}): Save {
  const save = normalise(
    SavePatchSchema.parse({
      id: "note",
      source: "local",
      sourceId: "note",
      url: "pond:local/note",
      title: null,
      description: null,
      mediaType: "text",
      files: [],
      tags: [],
      ...partial,
    }),
  );
  if (!save) {
    throw new Error("Fixture must produce a save");
  }
  return save;
}

function editorFromHost(root: HTMLElement) {
  const body = root.querySelector<HTMLElement>('[aria-label="Note"]');
  if (!body) {
    throw new Error("Missing note");
  }
  const editor = getNearestEditorFromDOMNode(body);
  if (!editor) {
    throw new Error("Missing editor");
  }
  return editor;
}

function hasLiveAnnouncement(message: string): boolean {
  return [...document.querySelectorAll<HTMLElement>('[role="status"]')].some(
    (element) => element.textContent === message,
  );
}

/**
 * Presses Enter once an open typeahead takes it. Lexical's menu shows its first option as selected straight away but
 * listens for Enter only after React's passive effects run, so an Enter pressed in between would reach the editor.
 * Until the menu takes it, each press is held back here so the editor never sees it.
 */
async function pressEnterInMenu(editor: LexicalEditor) {
  let missed = false;
  const unregister = editor.registerCommand(
    KEY_ENTER_COMMAND,
    () => {
      missed = true;
      return true;
    },
    COMMAND_PRIORITY_LOW,
  );
  try {
    await vi.waitFor(async () => {
      missed = false;
      await act(async () => {
        editor.dispatchCommand(
          KEY_ENTER_COMMAND,
          new KeyboardEvent("keydown", { key: "Enter" }),
        );
      });
      expect(missed).toBe(false);
    });
  } finally {
    unregister();
  }
}

function checklistItem(root: HTMLElement, text: string): HTMLElement {
  const item = [
    ...root.querySelectorAll<HTMLElement>('li[role="checkbox"]'),
  ].find((element) => element.textContent === text);
  if (!item) {
    throw new Error(`Missing checklist item ${text}`);
  }
  return item;
}

/** Clicks a checklist item on its check mark, or on its text. */
async function clickChecklistItem(
  item: HTMLElement,
  on: "mark" | "text",
): Promise<void> {
  const rect = item.getBoundingClientRect();
  const marker = getComputedStyle(item, "::before");
  const clientX =
    on === "mark"
      ? rect.left +
        Number.parseFloat(marker.left) +
        Number.parseFloat(marker.width) / 2
      : rect.left + rect.width / 2;
  await act(async () => {
    item.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY: rect.top + 8,
      }),
    );
  });
}

function pointerEvent(type: string, x: number, y: number): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event;
}

async function openBlockMenu(
  host: HTMLElement,
  block: HTMLElement,
): Promise<void> {
  const rect = block.getBoundingClientRect();
  await act(async () => {
    block.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        clientX: rect.left + Math.min(20, rect.width / 2),
        clientY: rect.top + Math.min(8, rect.height / 2),
      }),
    );
  });
  const grip = await vi.waitFor(() => {
    const element = host.querySelector<HTMLButtonElement>(
      '[aria-label="Move Block"]',
    );
    if (!element) throw new Error("Missing block grip");
    return element;
  });
  await act(async () => grip.click());
}

async function chooseMenuItem(label: string): Promise<void> {
  const item = await vi.waitFor(() => {
    const element = [
      ...document.querySelectorAll<HTMLElement>('[role^="menuitem"]'),
    ].find((candidate) => candidate.textContent?.includes(label));
    if (!element) throw new Error(`Missing ${label} item`);
    return element;
  });
  await act(async () => item.click());
}

function clipboardWriteSpy() {
  const writeText = vi.spyOn(navigator.clipboard, "writeText");
  onTestFinished(() => writeText.mockRestore());
  return writeText;
}

async function expectClipboardWrite(
  writeText: ReturnType<typeof clipboardWriteSpy>,
  markdown: string,
): Promise<void> {
  expect(writeText).toHaveBeenCalledWith(markdown);
  const result = writeText.mock.results.at(-1);
  if (result?.type !== "return") {
    throw new Error("Clipboard write did not return");
  }
  await expect(result.value).resolves.toBeUndefined();
}

/** Opens the ••• menu above a Note and picks an item by its label. */
async function chooseNoteOption(label: string): Promise<void> {
  const trigger = [...document.querySelectorAll("button")].find(
    (button) => button.getAttribute("aria-label") === "Note Options",
  );
  await act(async () => trigger?.click());
  await vi.waitFor(() => {
    const item = [...document.querySelectorAll('[role^="menuitem"]')].find(
      (element) => element.textContent?.includes(label),
    );
    expect(item).toBeDefined();
  });
  const item = [
    ...document.querySelectorAll<HTMLElement>('[role^="menuitem"]'),
  ].find((element) => element.textContent?.includes(label));
  await act(async () => item?.click());
}

describe("text viewer", () => {
  let host: HTMLDivElement;
  let root: Root;
  let written: PromiseWithResolvers<string>;

  beforeEach(() => {
    pool.clear();
    localStorage.removeItem(libraryScopedKey("pond.note.locked"));
    written = Promise.withResolvers<string>();
    bridge.use({
      tx: async () => {},
      openExternal: async () => ({ ok: true }),
      machinePace: async () => ({ thermal: "nominal", onBattery: false }),
      query: {
        "saves.readNote": ({ id }) => ({
          ok: true,
          markdown: pool.get(id)?.description ?? "",
          frontmatter: "",
          path: null,
          revision: null,
        }),
        "saves.writeNote": (input) => {
          written.resolve("markdown" in input ? input.markdown : input.source);
          return { ok: true, revision: null };
        },
        "saves.retitleNote": () => ({ ok: true }),
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
        "saves.listPage": () => ({
          rows: [],
          nextCursor: null,
          total: 0,
        }),
        "saves.searchFts": () => ({ ids: ["pic"], scores: {} }),
        "saves.getMany": () => [],
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    pool.clear();
  });

  it("shows Untitled and the body placeholder on a blank local note", async () => {
    const save = noteSave();
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const title = host.querySelector<HTMLInputElement>(
      'input[aria-label="Title"]',
    );
    expect(title?.placeholder).toBe(NOTE_TITLE_PLACEHOLDER);
    expect(document.activeElement).toBe(title);
    expect(host.textContent).toContain(NOTE_BODY_PLACEHOLDER);
  });

  it("persists the title without writing Untitled", async () => {
    const save = noteSave();
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const title = host.querySelector<HTMLInputElement>(
      'input[aria-label="Title"]',
    );
    if (!title) {
      throw new Error("Missing title");
    }
    await act(async () => {
      title.focus();
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(title, "Brief");
      title.dispatchEvent(new Event("input", { bubbles: true }));
      title.blur();
    });
    expect(window.pond.tx).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "note",
        patch: { title: "Brief" },
        meta: { actor: "user", actorReason: "user:rename" },
      }),
    );
  });

  it("persists markdown from the body editor", async () => {
    const save = noteSave();
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $createTextNode("Hello pond");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
      });
    });
    await act(async () => {
      expect(await written.promise).toBe("Hello pond");
    });
    expect(pool.get("note")?.description).toBe("Hello pond");
  });

  it("shows the text of the Note's file when it differs from the description", async () => {
    const save = noteSave({ title: "Spec", description: "Old" });
    pool.upsert(save);
    bridge.use({
      query: {
        "saves.readNote": () => ({
          ok: true,
          markdown: "Edited in another app",
          frontmatter: "---\ntags: [pond]\n---\n\n",
          path: "note.md",
          revision: null,
        }),
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
      },
    });
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() =>
      expect(host.textContent).toContain("Edited in another app"),
    );
  });

  it("shows an external append in an open clean editor", async () => {
    const file = {
      kind: "text_file" as const,
      path: "note.md",
      size: 1,
      sha256: "sha-before",
      mimeType: "text/markdown",
    };
    let disk = {
      markdown: "Before",
      frontmatter: "",
      revision: "sha-before",
    };
    bridge.use({
      query: {
        "saves.readNote": () => ({
          ok: true,
          markdown: disk.markdown,
          frontmatter: disk.frontmatter,
          path: "note.md",
          revision: disk.revision,
        }),
        "saves.writeNote": () => ({ ok: true, revision: disk.revision }),
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
      },
    });
    const save = noteSave({ description: "Before", files: [file] });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Before"));

    disk = {
      markdown: "Before\n\nAppended outside",
      frontmatter: "",
      revision: "sha-after",
    };
    const changed = noteSave({
      description: "Before\n\nAppended outside",
      files: [{ ...file, sha256: "sha-after" }],
    });
    pool.upsert(changed);
    await act(async () => root.render(<TextViewer save={changed} />));

    await vi.waitFor(() =>
      expect(host.textContent).toContain("Appended outside"),
    );
  });

  it("puts merged text into the editor without losing what was typed", async () => {
    const response = Promise.withResolvers<{
      ok: true;
      revision: string;
      merged: string;
    }>();
    let sent: string | null = null;
    bridge.use({
      query: {
        "saves.readNote": () => ({
          ok: true,
          markdown: "",
          frontmatter: "",
          path: null,
          revision: null,
        }),
        "saves.writeNote": (input) => {
          sent = "markdown" in input ? input.markdown : input.source;
          return response.promise;
        },
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
      },
    });
    const save = noteSave();
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $createTextNode("Typed here");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
      });
    });
    await vi.waitFor(() => expect(sent).toBe("Typed here"));
    const changed = noteSave({
      description: "Typed here",
      files: [
        {
          kind: "text_file",
          path: "note.md",
          size: 1,
          sha256: "sha-merged",
          mimeType: "text/markdown",
        },
      ],
    });
    pool.upsert(changed);
    await act(async () => root.render(<TextViewer save={changed} />));
    response.resolve({
      ok: true,
      revision: "sha-merged",
      merged: "Typed here\n\nAppended outside",
    });

    await vi.waitFor(() =>
      expect(host.textContent).toContain("Appended outside"),
    );
    expect(host.textContent).toContain("Typed here");
  });

  it("locks a Note against edits and remembers it", async () => {
    const save = noteSave({ title: "Spec", description: "Body" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await chooseNoteOption("Lock Editing");
    expect(host.querySelector('input[aria-label="Title"]')).toBeNull();
    expect(host.querySelector('[contenteditable="true"]')).toBeNull();
    expect(localStorage.getItem(libraryScopedKey("pond.note.locked"))).toBe(
      '["note"]',
    );
  });

  it("shows the Markdown source with its frontmatter", async () => {
    const save = noteSave({ title: "Spec", description: "**Bold**" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await chooseNoteOption("Show Markdown");
    const source = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Markdown"]',
    );
    expect(source?.value).toBe("**Bold**\n");
  });

  it("opens the slash menu for block commands", async () => {
    const save = noteSave();
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $createTextNode("/");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
        text.selectEnd();
      });
    });
    expect(document.body.textContent).toContain("Heading 1");
    expect(document.body.textContent).toContain("Heading 4");
    expect(document.body.textContent).toContain("Checklist");
    expect(document.body.textContent).toContain("Insert Media");
    expect(document.body.textContent).toContain("YouTube");
    expect(document.body.textContent).toContain("Code Block");
    expect(document.body.textContent).toContain("Diagram");
    expect(document.body.textContent).toContain("Collapsible Section");
    expect(document.body.textContent).toContain("Blockquote");
    expect(document.body.textContent).toContain("Divider");
  });

  it("shows the format bubble for a text selection", async () => {
    const save = noteSave({ description: "Hello" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.select(0, 5);
        }
      });
    });
    const labels = [...document.querySelectorAll("button")].map((button) =>
      button.getAttribute("aria-label"),
    );
    expect(labels).toEqual(
      expect.arrayContaining([
        "Text Style",
        "Bold",
        "Italic",
        "Strikethrough",
        "Underline",
        "Link",
        "Quote",
        "Collapse",
        "Inline Code",
        "Code Block",
        "List",
      ]),
    );
    const style = [...document.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Text Style",
    );
    expect(style?.textContent).toContain("Aa");
  });

  it("swaps the text-style glyph for the heading level", async () => {
    const save = noteSave({ description: "Title" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $createTextNode("Title");
        const heading = $createHeadingNode("h1");
        heading.append(text);
        $getRoot().clear();
        $getRoot().append(heading);
        text.select(0, 5);
      });
    });
    const style = [...document.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Text Style",
    );
    expect(style?.textContent).not.toContain("Aa");
    expect(style?.getAttribute("aria-pressed")).toBe("true");
    expect(style?.querySelector("svg")).not.toBeNull();
  });

  it("swaps the format bubble into a link editor", async () => {
    const save = noteSave({ description: "Hello" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.select(0, 5);
        }
      });
    });
    const link = [...document.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Link",
    );
    if (!link) {
      throw new Error("Missing Link");
    }
    await act(async () => {
      link.click();
    });
    const url = document.querySelector<HTMLInputElement>(
      'input[placeholder="Enter link URL"]',
    );
    expect(url).not.toBeNull();
    const labels = [...document.querySelectorAll("button")].map((button) =>
      button.getAttribute("aria-label"),
    );
    expect(labels).toEqual(expect.arrayContaining(["Open", "Remove Link"]));
    expect(labels).not.toContain("Bold");
  });

  it("shows the linked URL when the selection is a link", async () => {
    const save = noteSave({ description: "[Hello](https://pond.app)" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.select(0, 5);
        }
      });
    });
    const url = document.querySelector<HTMLInputElement>(
      'input[placeholder="Enter link URL"]',
    );
    expect(url?.value).toBe("https://pond.app");
    expect(
      [...document.querySelectorAll("button")].map((button) =>
        button.getAttribute("aria-label"),
      ),
    ).not.toContain("Bold");
  });

  it("applies format shortcuts to the selection", async () => {
    const save = noteSave({ description: "Hello" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.select(0, 5);
        }
      });
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, "bold");
    });
    const bubble = [...document.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Bold",
    );
    expect(bubble?.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows a block drag handle on a local note", async () => {
    const save = noteSave({ description: "Hello" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    expect(host.querySelector('[aria-label="Move Block"]')).not.toBeNull();
  });

  it("moves the block at the caret with the keyboard and announces it", async () => {
    const save = noteSave();
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const first = $createParagraphNode().append($createTextNode("First"));
        const second = $createParagraphNode().append($createTextNode("Second"));
        $getRoot().clear();
        $getRoot().append(first, second);
        second.selectEnd();
      });
    });
    await act(async () => {
      editor.dispatchCommand(
        KEY_DOWN_COMMAND,
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          metaKey: true,
          shiftKey: true,
          cancelable: true,
        }),
      );
    });
    expect(markdownFromEditor(editor).trim()).toBe("Second\n\nFirst");
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      "Moved block to position 1 of 2.",
    );
  });

  it("moves a nested-list parent with its children using the keyboard", async () => {
    const save = noteSave({ description: "- one\n  - nested\n- two" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $getRoot()
          .getAllTextNodes()
          .find((node) => node.getTextContent() === "one");
        if (!text) throw new Error("Missing nested-list parent");
        text.selectEnd();
      });
    });
    await act(async () => {
      editor.dispatchCommand(
        KEY_DOWN_COMMAND,
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          metaKey: true,
          shiftKey: true,
          cancelable: true,
        }),
      );
    });
    expect(markdownFromEditor(editor)).toBe("- two\n- one\n  - nested");
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      "Moved block to position 2 of 2.",
    );
  });

  it("moves a visible nested list item from its own grip", async () => {
    const save = noteSave({
      description: "- parent\n  - a\n  - b\n- after",
    });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("b"));
    const editor = editorFromHost(host);
    const nested = [...host.querySelectorAll<HTMLElement>("li")].find(
      (element) => element.textContent === "b",
    );
    if (!nested) throw new Error("Missing nested list item");
    const rect = nested.getBoundingClientRect();
    await act(async () => {
      nested.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          clientX: rect.left + Math.min(20, rect.width / 2),
          clientY: rect.top + Math.min(8, rect.height / 2),
        }),
      );
    });
    const grip = host.querySelector<HTMLButtonElement>(
      '[aria-label="Move Block"]',
    );
    if (!grip) throw new Error("Missing block grip");
    await act(async () => grip.click());
    const moveUp = await vi.waitFor(() => {
      const item = [
        ...document.querySelectorAll<HTMLElement>('[role^="menuitem"]'),
      ].find((element) => element.textContent?.includes("Move Up"));
      if (!item) throw new Error("Missing Move Up item");
      return item;
    });
    await act(async () => moveUp.click());
    await vi.waitFor(() => {
      expect(markdownFromEditor(editor)).toBe(
        "- parent\n  - b\n  - a\n- after",
      );
    });
  });

  it("renders imported text without editor chrome", async () => {
    const save = noteSave({
      source: "web",
      title: "Imported",
      description: "Read me",
    });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    expect(host.querySelector('input[aria-label="Title"]')).toBeNull();
    expect(host.textContent).toContain("Imported");
    expect(host.textContent).toContain("Read me");
    expect(host.textContent).not.toContain(NOTE_BODY_PLACEHOLDER);
    expect(host.querySelector('[contenteditable="true"]')).toBeNull();
    expect(host.querySelector('[aria-label="Move Block"]')).toBeNull();
  });

  it("keeps a broken diagram's error inside the note", async () => {
    const save = noteSave({
      description: "```mermaid\nflowchart TD\n  A -->\n```",
    });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(
      () => expect(host.textContent).toContain("Could not render diagram."),
      { timeout: 10_000 },
    );
    expect(document.body.textContent).not.toContain("Syntax error");
  });

  it("links a Save picked after [[ as a pond link", async () => {
    const save = noteSave();
    pool.upsert(save);
    pool.upsert(
      noteSave({
        id: "plan",
        sourceId: "plan",
        url: "pond:local/plan",
        title: "Launch Plan",
      }),
    );
    const searched: Array<string> = [];
    bridge.use({
      query: {
        "saves.searchFts": ({ q }) => {
          searched.push(q);
          return { ids: ["plan"], scores: {} };
        },
      },
    });
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $createTextNode("See [[Launch Pl");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
        text.selectEnd();
      });
    });
    await vi.waitFor(() => {
      const option = [...document.querySelectorAll('[role="option"]')].find(
        (item) => item.textContent?.includes("Launch Plan"),
      );
      expect(option).toBeDefined();
    });
    expect(searched.at(-1)).toBe("Launch Pl");
    const option = [...document.querySelectorAll('[role="option"]')].find(
      (item) => item.textContent?.includes("Launch Plan"),
    );
    await act(async () => {
      option?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(markdownFromEditor(editor)).toBe(
      "See [Launch Plan](pond://item/plan)",
    );
  });

  it("removes the slash query when inserting a collapsible", async () => {
    const save = noteSave();
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $createTextNode("/col");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
        text.selectEnd();
      });
    });
    const option = [...document.querySelectorAll('[role="option"]')].find(
      (item) => item.textContent?.includes("Collapsible Section"),
    );
    if (!option) {
      throw new Error("Missing Collapsible Section");
    }
    await act(async () => {
      option.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(markdownFromEditor(editor)).toContain(":::collapse");
    expect(markdownFromEditor(editor)).not.toContain("/col");
  });

  it("embeds a Save picked with /save as a block", async () => {
    const save = noteSave();
    pool.upsert(save);
    pool.upsert(pictureSave());
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $createTextNode("/save");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
        text.selectEnd();
      });
    });
    await clickOption("Embed Save");
    await act(async () => {
      editor.update(() => {
        const selection = $getSelection();
        if ($isRangeSelection(selection)) selection.insertText("Mood");
      });
    });
    await clickOption("Moodboard");
    expect(
      editor.read(() =>
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ),
    ).toEqual(["save-embed", "paragraph"]);
    expect(markdownFromEditor(editor)).toBe(
      '[Moodboard](pond://item/pic "embed")',
    );
    await vi.waitFor(() => {
      expect(
        host.querySelector('[aria-label="Open Moodboard"]'),
      ).not.toBeNull();
    });
  });

  it("embeds a Save picked from the keyboard", async () => {
    const save = noteSave();
    pool.upsert(save);
    pool.upsert(pictureSave());
    bridge.use({
      query: {
        "saves.listPage": () => ({
          rows: [],
          nextCursor: null,
          total: 0,
        }),
        "saves.searchFts": () => ({ ids: ["pic"], scores: {} }),
      },
    });
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    await act(async () => {
      editor.update(() => {
        const text = $createTextNode("/save Mood");
        const paragraph = $createParagraphNode();
        paragraph.append(text);
        $getRoot().clear();
        $getRoot().append(paragraph);
        text.selectEnd();
      });
    });
    await vi.waitFor(() => {
      expect(
        document.querySelector('[aria-label="Embed a Save"] [role="option"]'),
      ).not.toBeNull();
    });
    await vi.waitFor(() => {
      expect(
        document.querySelector(
          '[aria-label="Embed a Save"] [aria-selected="true"]',
        )?.textContent,
      ).toBe("Moodboard");
    });
    await pressEnterInMenu(editor);
    expect(markdownFromEditor(editor)).toBe(
      '[Moodboard](pond://item/pic "embed")',
    );
  });

  it("shows an embedded Save in Quick Preview and on the Note's card", async () => {
    const save = noteSave({
      description: 'Look:\n\n[Moodboard](pond://item/pic "embed")',
    });
    pool.upsert(save);
    pool.upsert(pictureSave());
    await act(async () => root.render(<NotePreview save={save} />));
    await vi.waitFor(() => {
      expect(
        host.querySelector('[aria-label="Open Moodboard"]'),
      ).not.toBeNull();
    });
    await act(async () => root.render(<CardThumb save={save} />));
    expect(host.querySelector("[data-note-embed]")).not.toBeNull();
  });

  it("copies one block's Markdown from its grip menu", async () => {
    const save = noteSave({ description: "First\n\nSecond" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Second"));
    const editor = editorFromHost(host);
    const first = host.querySelector<HTMLElement>('[aria-label="Note"] p');
    if (!first) throw new Error("Missing first block");
    const writeText = clipboardWriteSpy();
    await openBlockMenu(host, first);
    await chooseMenuItem("Copy Markdown");
    await expectClipboardWrite(writeText, "First");
    expect(markdownFromEditor(editor)).toBe("First\n\nSecond");
  });

  it("copies canonical selected blocks from the group menu", async () => {
    const save = noteSave({
      description: "- one\n  - nested\n- two\n\nAfter",
    });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("After"));
    const editor = editorFromHost(host);
    const keys = editor.read(() =>
      $canonicalBlockKeys().filter((key) => {
        const text = $getNodeByKey(key)?.getTextContent();
        return text === "one" || text === "After";
      }),
    );
    expect(keys).toHaveLength(2);
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys(keys);
      });
    });
    await vi.waitFor(() =>
      expect(document.querySelectorAll("[data-note-block-halo]")).toHaveLength(
        2,
      ),
    );
    const item = host.querySelector<HTMLElement>('[aria-label="Note"] ul > li');
    if (!item) throw new Error("Missing selected list item");
    const writeText = clipboardWriteSpy();
    await openBlockMenu(host, item);
    expect(document.body.textContent).toContain("2 blocks");
    await chooseMenuItem("Copy Markdown");
    await expectClipboardWrite(writeText, "- one\n  - nested\n\nAfter");
    expect(markdownFromEditor(editor)).toBe(
      "- one\n  - nested\n- two\n\nAfter",
    );
  });

  it("duplicates one block from its grip menu", async () => {
    const save = noteSave({ description: "First\n\nSecond" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Second"));
    const editor = editorFromHost(host);
    const first = host.querySelector<HTMLElement>('[aria-label="Note"] p');
    if (!first) throw new Error("Missing first block");
    await openBlockMenu(host, first);
    await chooseMenuItem("Duplicate");
    await vi.waitFor(() => {
      expect(markdownFromEditor(editor)).toBe("First\n\nFirst\n\nSecond");
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        "Duplicated 1 block.",
      );
    });
  });

  it("duplicates canonical selected blocks from the group menu", async () => {
    const save = noteSave({ description: "First\n\nSecond\n\nThird" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Third"));
    const editor = editorFromHost(host);
    const keys = editor.read(() =>
      $canonicalBlockKeys().filter((key) => {
        const text = $getNodeByKey(key)?.getTextContent();
        return text === "First" || text === "Second";
      }),
    );
    expect(keys).toHaveLength(2);
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys(keys);
      });
    });
    const first = host.querySelector<HTMLElement>('[aria-label="Note"] p');
    if (!first) throw new Error("Missing selected block");
    await openBlockMenu(host, first);
    expect(document.body.textContent).toContain("2 blocks");
    await chooseMenuItem("Duplicate");
    await vi.waitFor(() => {
      expect(markdownFromEditor(editor)).toBe(
        "First\n\nSecond\n\nFirst\n\nSecond\n\nThird",
      );
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        "Duplicated 2 blocks.",
      );
    });
    editor.read(() => {
      expect($isNodeSelection($getSelection())).toBe(true);
      const selected = $selectedCanonicalBlockKeys();
      expect(selected).toHaveLength(2);
      expect(selected.some((key) => keys.includes(key))).toBe(false);
    });
  });

  it("duplicates a selected nested block with Cmd+D and undoes it in one step", async () => {
    const source = "- one\n  - nested\n    - deep\n- two";
    const save = noteSave({ description: source });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("nested"));
    const editor = editorFromHost(host);
    const nested = editor.read(() =>
      $canonicalBlockKeys().find(
        (key) => $getNodeByKey(key)?.getTextContent() === "nested",
      ),
    );
    if (!nested) throw new Error("Missing nested block");
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys([nested]);
      });
    });
    await act(async () => {
      editor.dispatchCommand(
        KEY_DOWN_COMMAND,
        new KeyboardEvent("keydown", {
          key: "d",
          metaKey: true,
          cancelable: true,
        }),
      );
    });
    expect(markdownFromEditor(editor)).toBe(
      "- one\n  - nested\n    - deep\n  - nested\n    - deep\n- two",
    );
    await act(async () => {
      editor.dispatchCommand(
        KEY_DOWN_COMMAND,
        new KeyboardEvent("keydown", {
          key: "z",
          metaKey: true,
          cancelable: true,
        }),
      );
    });
    await vi.waitFor(() => {
      expect(markdownFromEditor(editor)).toBe(source);
    });
  });

  it("duplicates a physical single block inside a collapsible with Cmd+D", async () => {
    const save = noteSave({
      description: ":::collapse\nTitle\n\nInner one\n\nInner two\n:::",
    });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Inner one"));
    const editor = editorFromHost(host);
    const inner = editor.read(() => {
      const text = $getRoot()
        .getAllTextNodes()
        .find((node) => node.getTextContent() === "Inner one");
      const parent = $isTextNode(text) ? text.getParent() : null;
      return parent?.getKey();
    });
    if (!inner) throw new Error("Missing inner block");
    await act(async () => {
      editor.update(() => {
        const selection = $createNodeSelection();
        selection.add(inner);
        $setSelection(selection);
      });
    });
    await act(async () => {
      editor.dispatchCommand(
        KEY_DOWN_COMMAND,
        new KeyboardEvent("keydown", {
          key: "d",
          metaKey: true,
          cancelable: true,
        }),
      );
    });
    expect(markdownFromEditor(editor)).toBe(
      ":::collapse\nTitle\n\nInner one\n\nInner one\n\nInner two\n:::",
    );
  });

  it("moves selected blocks to a new Note only after the new Note is written", async () => {
    const source = "- one\n  - nested\n- two\n\nAfter";
    const events: Array<string> = [];
    bridge.use({
      tx: async () => {},
      query: {
        "saves.readNote": () => ({
          ok: true,
          markdown: source,
          frontmatter: "",
          path: "note.md",
          revision: "x",
        }),
        "saves.writeNote": (input) => {
          events.push(
            `write:${"markdown" in input ? input.markdown : input.source}`,
          );
          return { ok: true, revision: "x" };
        },
        "saves.extractNote": (input) => {
          events.push(`extract:${input.markdown}`);
          return { ok: true, id: "target" };
        },
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
      },
    });
    const save = noteSave({
      description: source,
      files: [
        {
          kind: "text_file",
          path: "note.md",
          size: 1,
          sha256: "x",
          mimeType: "text/markdown",
        },
      ],
    });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("After"));
    const editor = editorFromHost(host);
    const keys = editor.read(() =>
      $canonicalBlockKeys().filter((key) => {
        const text = $getNodeByKey(key)?.getTextContent();
        return text === "one" || text === "After";
      }),
    );
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys(keys);
      });
    });
    const first = host.querySelector<HTMLElement>('[aria-label="Note"] li');
    if (!first) throw new Error("Missing selected block");
    await openBlockMenu(host, first);
    expect(document.body.textContent).toContain("2 blocks");
    await chooseMenuItem("Extract to New Note");
    await vi.waitFor(() => {
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        "Moved 2 blocks to a new Note.",
      );
    });
    expect(markdownFromEditor(editor)).toBe("- two");
    expect(events).toEqual([
      `write:${source}`,
      "extract:- one\n  - nested\n\nAfter",
      "write:- two",
    ]);
  });

  it("moves selected blocks to the end of an existing Note only after it has them", async () => {
    const source = "- one\n  - nested\n- two\n\nAfter";
    const events: Array<string> = [];
    bridge.use({
      tx: async () => {},
      query: {
        "saves.readNote": () => ({
          ok: true,
          markdown: source,
          frontmatter: "",
          path: "note.md",
          revision: "x",
        }),
        "saves.writeNote": (input) => {
          events.push(
            `write:${"markdown" in input ? input.markdown : input.source}`,
          );
          return { ok: true, revision: "x" };
        },
        "saves.queryPage": () => ({
          ids: ["note", "plans"],
          total: 2,
          nextCursor: null,
          libraryId: "library",
          revision: 1,
        }),
        "saves.appendNote": (input) => {
          events.push(`append:${input.targetId}:${input.markdown}`);
          return { ok: true, revision: "y" };
        },
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
      },
    });
    const save = noteSave({
      description: source,
      files: [
        {
          kind: "text_file",
          path: "note.md",
          size: 1,
          sha256: "x",
          mimeType: "text/markdown",
        },
      ],
    });
    pool.upsert(save);
    pool.upsert(
      noteSave({
        id: "plans",
        sourceId: "plans",
        url: "pond:local/plans",
        title: "Plans",
      }),
    );
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("After"));
    const editor = editorFromHost(host);
    const keys = editor.read(() =>
      $canonicalBlockKeys().filter((key) => {
        const text = $getNodeByKey(key)?.getTextContent();
        return text === "one" || text === "After";
      }),
    );
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys(keys);
      });
    });
    const first = host.querySelector<HTMLElement>('[aria-label="Note"] li');
    if (!first) throw new Error("Missing selected block");
    await openBlockMenu(host, first);
    await chooseMenuItem("Append to Existing Note");
    const target = await vi.waitFor(() => {
      const options = [
        ...document.querySelectorAll<HTMLElement>(
          '[aria-label="Move 2 Blocks to Note"] [role="option"]',
        ),
      ];
      expect(options.map((option) => option.textContent)).toEqual([
        expect.stringContaining("Plans"),
      ]);
      return options[0];
    });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Search Notes",
    );
    await act(async () => target?.click());
    await vi.waitFor(() => {
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        "Moved 2 blocks to Plans.",
      );
    });
    expect(markdownFromEditor(editor)).toBe("- two");
    expect(events).toEqual([
      `write:${source}`,
      "append:plans:- one\n  - nested\n\nAfter",
      "write:- two",
    ]);
  });

  it("keeps a block in its Note when the new Note can't be written", async () => {
    bridge.use({
      tx: async () => {},
      query: {
        "saves.readNote": ({ id }) => ({
          ok: true,
          markdown: pool.get(id)?.description ?? "",
          frontmatter: "",
          path: null,
          revision: null,
        }),
        "saves.writeNote": () => ({ ok: true, revision: null }),
        "saves.extractNote": () => ({
          ok: false,
          error: "Couldn't make the new Note. Nothing was moved.",
        }),
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
      },
    });
    const save = noteSave({ description: "First\n\nSecond" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Second"));
    const editor = editorFromHost(host);
    const first = host.querySelector<HTMLElement>('[aria-label="Note"] p');
    if (!first) throw new Error("Missing first block");
    await openBlockMenu(host, first);
    await chooseMenuItem("Extract to New Note");
    await vi.waitFor(() => {
      expect(
        host.querySelector('[aria-label="Note"][contenteditable="true"]'),
      ).not.toBeNull();
    });
    expect(markdownFromEditor(editor)).toBe("First\n\nSecond");
  });

  it("offers no extraction in a read-only Note", async () => {
    const save = noteSave({ source: "pinterest", description: "First" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("First"));
    expect(host.querySelector('[aria-label="Move Block"]')).toBeNull();
  });

  it("expands and contracts canonical selected blocks with Shift+Arrow and announces it", async () => {
    const source = "First\n\nSecond\n\nThird\n\nFourth";
    const save = noteSave({ description: source });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Fourth"));
    const editor = editorFromHost(host);
    const note = host.querySelector<HTMLElement>('[aria-label="Note"]');
    if (!note) throw new Error("Missing note editor");
    const keys = editor.read(() => $canonicalBlockKeys());
    const [first, second, third] = keys;
    if (!first || !second || !third) throw new Error("Missing fixture blocks");
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys([second]);
      });
    });
    await act(async () => {
      note.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    editor.read(() => {
      expect($selectedCanonicalBlockKeys()).toEqual([second, third]);
    });
    expect(markdownFromEditor(editor)).toBe(source);
    await vi.waitFor(() =>
      expect(document.querySelectorAll("[data-note-block-halo]")).toHaveLength(
        2,
      ),
    );
    expect(hasLiveAnnouncement("Selected 2 blocks.")).toBe(true);

    await act(async () => {
      editor.dispatchCommand(
        KEY_ARROW_UP_COMMAND,
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          shiftKey: true,
          cancelable: true,
        }),
      );
    });
    editor.read(() => {
      expect($selectedCanonicalBlockKeys()).toEqual([second]);
    });

    await act(async () => {
      editor.dispatchCommand(
        KEY_ARROW_UP_COMMAND,
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          shiftKey: true,
          cancelable: true,
        }),
      );
    });
    editor.read(() => {
      expect($selectedCanonicalBlockKeys()).toEqual([first, second]);
    });
    expect(markdownFromEditor(editor)).toBe(source);
  });

  it("keeps Shift+Arrow selection at the first and last document blocks", async () => {
    const save = noteSave({ description: "First\n\nSecond" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Second"));
    const editor = editorFromHost(host);
    const keys = editor.read(() => $canonicalBlockKeys());
    const [first, last] = [keys.at(0), keys.at(-1)];
    if (!first || !last) throw new Error("Missing fixture blocks");

    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys([first]);
      });
      editor.dispatchCommand(
        KEY_ARROW_UP_COMMAND,
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          shiftKey: true,
          cancelable: true,
        }),
      );
    });
    editor.read(() => {
      expect($selectedCanonicalBlockKeys()).toEqual([first]);
    });
    expect(hasLiveAnnouncement("No block above the selection.")).toBe(true);

    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys([last]);
      });
      editor.dispatchCommand(
        KEY_ARROW_DOWN_COMMAND,
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          shiftKey: true,
          cancelable: true,
        }),
      );
    });
    editor.read(() => {
      expect($selectedCanonicalBlockKeys()).toEqual([last]);
    });
    expect(hasLiveAnnouncement("No block below the selection.")).toBe(true);
  });

  it("expands through visible nested list items without selecting structural wrappers", async () => {
    const source = "- one\n  - nested\n- two";
    const save = noteSave({ description: source });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("nested"));
    const editor = editorFromHost(host);
    const one = editor.read(() =>
      $canonicalBlockKeys().find(
        (key) => $getNodeByKey(key)?.getTextContent() === "one",
      ),
    );
    if (!one) throw new Error("Missing nested-list parent");
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys([one]);
      });
    });
    for (let index = 0; index < 2; index += 1) {
      await act(async () => {
        editor.dispatchCommand(
          KEY_ARROW_DOWN_COMMAND,
          new KeyboardEvent("keydown", {
            key: "ArrowDown",
            shiftKey: true,
            cancelable: true,
          }),
        );
      });
    }
    editor.read(() => {
      const selected = $selectedCanonicalBlockKeys();
      expect(
        selected.map((key) => $getNodeByKey(key)?.getTextContent()),
      ).toEqual(["one", "nested", "two"]);
    });
    expect(markdownFromEditor(editor)).toBe(source);
  });

  it("expands across atomic containers and custom nodes as whole canonical blocks", async () => {
    const source = [
      "Before",
      "",
      ":::collapse",
      "Title",
      "",
      "Hidden paragraph",
      ":::",
      "",
      "After",
      "",
      '[Moodboard](pond://item/abc123 "embed")',
      "",
      "End",
    ].join("\n");
    const save = noteSave({ description: source });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Hidden"));
    const editor = editorFromHost(host);
    const keys = editor.read(() => $canonicalBlockKeys());
    expect(keys).toHaveLength(5);
    const first = keys.at(0);
    if (!first) throw new Error("Missing first block");
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys([first]);
      });
    });
    for (let index = 0; index < 4; index += 1) {
      await act(async () => {
        editor.dispatchCommand(
          KEY_ARROW_DOWN_COMMAND,
          new KeyboardEvent("keydown", {
            key: "ArrowDown",
            shiftKey: true,
            cancelable: true,
          }),
        );
      });
    }
    editor.read(() => {
      expect($selectedCanonicalBlockKeys()).toEqual(keys);
    });
    expect(markdownFromEditor(editor)).toBe(source);
  });

  it("returns to editing at the active selected block with Enter", async () => {
    const source = "First\n\nSecond\n\nThird";
    const save = noteSave({ description: source });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Third"));
    const editor = editorFromHost(host);
    const keys = editor.read(() => $canonicalBlockKeys());
    const second = keys.at(1);
    if (!second) throw new Error("Missing second block");
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys([second]);
      });
      editor.dispatchCommand(
        KEY_ARROW_DOWN_COMMAND,
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          shiftKey: true,
          cancelable: true,
        }),
      );
      editor.dispatchCommand(
        KEY_ENTER_COMMAND,
        new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
      );
    });
    editor.read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) return;
      expect(selection.isCollapsed()).toBe(true);
      expect(selection.anchor.getNode().getTextContent()).toBe("Third");
    });
    expect(markdownFromEditor(editor)).toBe(source);
    await vi.waitFor(() =>
      expect(document.querySelectorAll("[data-note-block-halo]")).toHaveLength(
        0,
      ),
    );
  });

  it("returns to editing at a closed collapsible title with Enter", async () => {
    const source = ":::collapse closed\nTitle\n\nHidden paragraph\n:::";
    const save = noteSave({ description: source });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Title"));
    const editor = editorFromHost(host);
    const collapsible = editor.read(() =>
      $canonicalBlockKeys().find(
        (key) => $getNodeByKey(key)?.getType() === "collapsible-container",
      ),
    );
    if (!collapsible) throw new Error("Missing collapsible block");
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys([collapsible]);
      });
      editor.dispatchCommand(
        KEY_ENTER_COMMAND,
        new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
      );
    });
    editor.read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) return;
      expect(selection.anchor.getNode().getTextContent()).toBe("Title");
    });
    expect(markdownFromEditor(editor)).toBe(source);
  });

  it("returns to editing at the first selected block without a keyboard active block", async () => {
    const save = noteSave({ description: "First\n\nSecond\n\nThird" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Third"));
    const editor = editorFromHost(host);
    const keys = editor.read(() => $canonicalBlockKeys());
    const selected = keys.slice(1, 3);
    expect(selected).toHaveLength(2);
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys(selected);
      });
      editor.dispatchCommand(
        KEY_ENTER_COMMAND,
        new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
      );
    });
    editor.read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) return;
      expect(selection.anchor.getNode().getTextContent()).toBe("Second");
    });
  });

  it("exits a selected media block at the nearest following edit position with Enter", async () => {
    const source = 'Before\n\n[Moodboard](pond://item/abc123 "embed")\n\nAfter';
    const save = noteSave({ description: source });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("After"));
    const editor = editorFromHost(host);
    const embed = editor.read(() =>
      $canonicalBlockKeys().find(
        (key) => $getNodeByKey(key)?.getType() === "save-embed",
      ),
    );
    if (!embed) throw new Error("Missing embed block");
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys([embed]);
      });
      editor.dispatchCommand(
        KEY_ENTER_COMMAND,
        new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
      );
    });
    editor.read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) return;
      expect(selection.anchor.getNode().getTextContent()).toBe("After");
    });
    expect(markdownFromEditor(editor)).toBe(source);
  });

  it("keeps modifier movement chords from converting a multi-block selection", async () => {
    const source = "First\n\nSecond\n\nThird";
    const save = noteSave({ description: source });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Third"));
    const editor = editorFromHost(host);
    const note = host.querySelector<HTMLElement>('[aria-label="Note"]');
    if (!note) throw new Error("Missing note editor");
    const keys = editor.read(() => $canonicalBlockKeys().slice(0, 2));
    expect(keys).toHaveLength(2);
    await act(async () => {
      editor.update(() => {
        $selectCanonicalBlockKeys(keys);
      });
      note.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    editor.read(() => {
      expect($isNodeSelection($getSelection())).toBe(true);
      expect($selectedCanonicalBlockKeys()).toEqual(keys);
    });
    expect(markdownFromEditor(editor)).toBe(source);
  });

  it("selects a block from its grip and deletes it from the menu", async () => {
    const save = noteSave({ description: "First\n\nSecond" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Second"));
    const editor = editorFromHost(host);
    const note = host.querySelector<HTMLElement>('[aria-label="Note"]');
    if (!note) throw new Error("Missing note editor");
    const first = note.children[0];
    if (!isElement(first)) throw new Error("Missing first block");
    const rect = first.getBoundingClientRect();
    await act(async () => {
      first.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          clientX: rect.left + Math.min(20, rect.width / 2),
          clientY: rect.top + Math.min(8, rect.height / 2),
        }),
      );
    });
    const grip = host.querySelector<HTMLButtonElement>(
      '[aria-label="Move Block"]',
    );
    if (!grip) throw new Error("Missing block grip");
    await act(async () => grip.click());
    await vi.waitFor(() => {
      expect(document.querySelectorAll("[data-note-block-halo]")).toHaveLength(
        1,
      );
      expect(document.body.textContent).toContain("Delete");
    });
    editor.read(() => {
      expect($isNodeSelection($getSelection())).toBe(true);
    });
    const halo = document.querySelector<HTMLElement>("[data-note-block-halo]");
    if (!halo) throw new Error("Missing block halo");
    const haloRect = halo.getBoundingClientRect();
    const noteRect = note.getBoundingClientRect();
    expect(Math.abs(haloRect.left - rect.left)).toBeLessThan(2);
    expect(Math.abs(haloRect.top - rect.top)).toBeLessThan(2);
    expect(Math.abs(haloRect.width - noteRect.width)).toBeLessThan(2);
    expect(
      [...document.querySelectorAll("button")].map((button) =>
        button.getAttribute("aria-label"),
      ),
    ).not.toContain("Bold");
    const deleteItem = [
      ...document.querySelectorAll<HTMLElement>('[role^="menuitem"]'),
    ].find((element) => element.textContent?.includes("Delete"));
    if (!deleteItem) throw new Error("Missing Delete item");
    await act(async () => deleteItem.click());
    await vi.waitFor(() => {
      expect(markdownFromEditor(editor)).not.toContain("First");
      expect(markdownFromEditor(editor)).toContain("Second");
    });
  });

  it("marquee-selects blocks, deletes them natively, and clears with Escape", async () => {
    const save = noteSave({ description: "First\n\nSecond\n\nThird" });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Third"));
    const editor = editorFromHost(host);
    const note = host.querySelector<HTMLElement>('[aria-label="Note"]');
    const body = note?.parentElement;
    const documentElement = body?.parentElement;
    const first = note?.children[0];
    const second = note?.children[1];
    if (
      !note ||
      !body ||
      !documentElement ||
      !isElement(first) ||
      !isElement(second)
    ) {
      throw new Error("Missing note blocks");
    }
    const noteRect = note.getBoundingClientRect();
    const firstRect = first.getBoundingClientRect();
    const secondRect = second.getBoundingClientRect();
    const startX = noteRect.left - 8;
    const startY = firstRect.top + 1;
    const endX = noteRect.right - 1;
    const endY = secondRect.bottom - 1;
    await act(async () => {
      documentElement.dispatchEvent(
        pointerEvent("pointerdown", startX, startY),
      );
      window.dispatchEvent(pointerEvent("pointermove", endX, endY));
    });
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll("[data-selection-marquee]"),
      ).toHaveLength(1),
    );
    expect(document.querySelectorAll("[data-note-block-halo]")).toHaveLength(2);
    await act(async () => {
      window.dispatchEvent(pointerEvent("pointerup", endX, endY));
    });
    await vi.waitFor(() => {
      expect(
        document.querySelectorAll("[data-selection-marquee]"),
      ).toHaveLength(0);
      expect(document.querySelectorAll("[data-note-block-halo]")).toHaveLength(
        2,
      );
    });
    const selectedCount = editor.read(() => {
      const selection = $getSelection();
      return $isNodeSelection(selection) ? selection.getNodes().length : 0;
    });
    expect(selectedCount).toBe(2);
    await act(async () => {
      editor.dispatchCommand(
        KEY_BACKSPACE_COMMAND,
        new KeyboardEvent("keydown", { key: "Backspace" }),
      );
    });
    await vi.waitFor(() => {
      expect(markdownFromEditor(editor)).not.toContain("First");
      expect(markdownFromEditor(editor)).not.toContain("Second");
      expect(markdownFromEditor(editor)).toContain("Third");
    });

    await act(async () => {
      documentElement.dispatchEvent(
        pointerEvent("pointerdown", startX, startY),
      );
      window.dispatchEvent(
        pointerEvent("pointermove", endX, firstRect.bottom - 1),
      );
      window.dispatchEvent(
        pointerEvent("pointerup", endX, firstRect.bottom - 1),
      );
    });
    await vi.waitFor(() =>
      expect(document.querySelectorAll("[data-note-block-halo]")).toHaveLength(
        1,
      ),
    );
    await act(async () => {
      editor.dispatchCommand(
        KEY_ESCAPE_COMMAND,
        new KeyboardEvent("keydown", { key: "Escape" }),
      );
    });
    await vi.waitFor(() =>
      expect(document.querySelectorAll("[data-note-block-halo]")).toHaveLength(
        0,
      ),
    );
    editor.read(() => {
      expect($getSelection()).toBeNull();
    });
  });

  it("moves a block inside a collapsible from its own grip", async () => {
    const save = noteSave({
      description:
        "Before\n\n:::collapse\nTitle\n\nInner one\n\nInner two\n:::\n\nAfter",
    });
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() => expect(host.textContent).toContain("Inner two"));
    const editor = editorFromHost(host);
    const inner = [
      ...host.querySelectorAll<HTMLElement>('[aria-label="Note"] p'),
    ].find((element) => element.textContent === "Inner two");
    if (!inner) throw new Error("Missing inner block");
    const rect = inner.getBoundingClientRect();
    await act(async () => {
      inner.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          clientX: rect.left + Math.min(20, rect.width / 2),
          clientY: rect.top + Math.min(8, rect.height / 2),
        }),
      );
    });
    const grip = host.querySelector<HTMLButtonElement>(
      '[aria-label="Move Block"]',
    );
    if (!grip) throw new Error("Missing block grip");
    await act(async () => grip.click());
    const moveUp = await vi.waitFor(() => {
      const item = [
        ...document.querySelectorAll<HTMLElement>('[role^="menuitem"]'),
      ].find((element) => element.textContent?.includes("Move Up"));
      if (!item) throw new Error("Missing Move Up item");
      return item;
    });
    await act(async () => moveUp.click());
    await vi.waitFor(() => {
      expect(markdownFromEditor(editor)).toContain(
        ":::collapse\nTitle\n\nInner two\n\nInner one\n:::",
      );
    });
    expect(markdownFromEditor(editor).startsWith("Before")).toBe(true);
  });

  it("moves a selected image inside a collapsible with the keyboard", async () => {
    const save = noteSave();
    pool.upsert(save);
    await act(async () => root.render(<TextViewer save={save} />));
    const editor = editorFromHost(host);
    let contentKey = "";
    await act(async () => {
      editor.update(() => {
        const image = $createImageNode({
          src: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
          alt: "Pixel",
        });
        const content = $createCollapsibleContentNode().append(
          $createParagraphNode().append($createTextNode("Text")),
          image,
        );
        contentKey = content.getKey();
        $getRoot().clear();
        $getRoot().append(
          $createParagraphNode().append($createTextNode("Before")),
          $createCollapsibleContainerNode(true).append(
            $createCollapsibleTitleNode().append(
              $createParagraphNode().append($createTextNode("Title")),
            ),
            content,
          ),
        );
        const selection = $createNodeSelection();
        selection.add(image.getKey());
        $setSelection(selection);
      });
    });
    await act(async () => {
      editor.dispatchCommand(
        KEY_DOWN_COMMAND,
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          metaKey: true,
          shiftKey: true,
          cancelable: true,
        }),
      );
    });
    const order = editor.read(() => {
      const content = $getNodeByKey(contentKey);
      return $isElementNode(content)
        ? content.getChildren().map((node) => node.getType())
        : [];
    });
    expect(order).toEqual(["image", "paragraph"]);
  });
});

function pictureSave(): Save {
  const save = normalise(
    SavePatchSchema.parse({
      id: "pic",
      source: "web",
      sourceId: "pic",
      url: "https://example.test/pic",
      title: "Moodboard",
      description: null,
      mediaType: "image",
      files: [
        {
          kind: "image",
          path: "pic.png",
          sha256: "a",
          size: 1,
          width: 800,
          height: 600,
        },
      ],
      tags: [],
    }),
  );
  if (!save) throw new Error("Fixture must produce a save");
  return save;
}

async function clickOption(label: string): Promise<void> {
  await vi.waitFor(() => {
    const found = [...document.querySelectorAll('[role="option"]')].some(
      (item) => item.textContent?.includes(label),
    );
    expect(found).toBe(true);
  });
  const option = [...document.querySelectorAll('[role="option"]')].find(
    (item) => item.textContent?.includes(label),
  );
  await act(async () => {
    option?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("note preview", () => {
  let host: HTMLDivElement;
  let root: Root;
  let writes: Array<string>;

  beforeEach(() => {
    pool.clear();
    localStorage.removeItem(libraryScopedKey("pond.note.locked"));
    writes = [];
    bridge.use({
      tx: async () => {},
      openExternal: async () => ({ ok: true }),
      query: {
        "saves.readNote": ({ id }) => ({
          ok: true,
          markdown: pool.get(id)?.description ?? "",
          frontmatter: "",
          path: "note.md",
          revision: null,
        }),
        "saves.writeNote": (input) => {
          writes.push("markdown" in input ? input.markdown : input.source);
          return { ok: true, revision: null };
        },
        "saves.retitleNote": () => ({ ok: true }),
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    pool.clear();
  });

  it("ticks a checklist item and writes it to the Note's file", async () => {
    const save = noteSave({
      title: "Shop",
      description: "- [ ] Milk\n- [ ] Eggs",
    });
    pool.upsert(save);
    await act(async () => root.render(<NotePreview save={save} />));
    await clickChecklistItem(checklistItem(host, "Milk"), "mark");
    expect(checklistItem(host, "Milk").getAttribute("aria-checked")).toBe(
      "true",
    );
    await vi.waitFor(() =>
      expect(writes.at(-1)).toBe("- [x] Milk\n- [ ] Eggs"),
    );
    expect(host.querySelector('[contenteditable="true"]')).toBeNull();

    await act(async () => root.render(<TextViewer save={save} />));
    await vi.waitFor(() =>
      expect(checklistItem(host, "Milk").getAttribute("aria-checked")).toBe(
        "true",
      ),
    );
    expect(checklistItem(host, "Eggs").getAttribute("aria-checked")).toBe(
      "false",
    );
  });

  it("unticks a ticked item", async () => {
    const save = noteSave({ description: "- [x] Milk" });
    pool.upsert(save);
    await act(async () => root.render(<NotePreview save={save} />));
    await clickChecklistItem(checklistItem(host, "Milk"), "mark");
    await vi.waitFor(() => expect(writes.at(-1)).toBe("- [ ] Milk"));
  });

  it("leaves the item alone when its text is clicked", async () => {
    const save = noteSave({ description: "- [ ] Milk" });
    pool.upsert(save);
    await act(async () => root.render(<NotePreview save={save} />));
    await clickChecklistItem(checklistItem(host, "Milk"), "text");
    expect(checklistItem(host, "Milk").getAttribute("aria-checked")).toBe(
      "false",
    );
    // Unmounting flushes any write still waiting on the debounce.
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(writes).toEqual([]);
  });

  it("keeps a locked Note's checklist as it is", async () => {
    const save = noteSave({ description: "- [ ] Milk" });
    pool.upsert(save);
    localStorage.setItem(
      libraryScopedKey("pond.note.locked"),
      JSON.stringify([save.id]),
    );
    await act(async () => root.render(<NotePreview save={save} />));
    await clickChecklistItem(checklistItem(host, "Milk"), "mark");
    expect(checklistItem(host, "Milk").getAttribute("aria-checked")).toBe(
      "false",
    );
    // Unmounting flushes any write still waiting on the debounce.
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(writes).toEqual([]);
  });

  it("keeps an imported Note's checklist as it is", async () => {
    const save = noteSave({ source: "web", description: "- [ ] Milk" });
    pool.upsert(save);
    await act(async () => root.render(<NotePreview save={save} />));
    await clickChecklistItem(checklistItem(host, "Milk"), "mark");
    expect(checklistItem(host, "Milk").getAttribute("aria-checked")).toBe(
      "false",
    );
  });
});
