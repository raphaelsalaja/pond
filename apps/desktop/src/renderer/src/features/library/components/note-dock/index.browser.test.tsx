import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { getNearestEditorFromDOMNode } from "lexical";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { noteDock } from "@/features/saves/viewers";
import { bridge } from "@/shared/test/pond-bridge";
import { NoteDock, NoteViewer } from "./index";

function noteSave(id: string, title: string): Save {
  const save = normalise(
    SavePatchSchema.parse({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      title,
      description: `${title} body`,
      mediaType: "text",
      files: [],
      tags: [],
    }),
  );
  if (!save) {
    throw new Error("Fixture must produce a save");
  }
  return save;
}

function pane(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-note-dock]");
}

/** Every Lexical editing surface on the page, one per editing session. */
function editors(): Array<HTMLElement> {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[aria-label="Note"][contenteditable="true"]',
    ),
  ];
}

function paneTitle(): string | undefined {
  return pane()?.querySelector<HTMLInputElement>('input[aria-label="Title"]')
    ?.value;
}

function dockItem(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
    (element) => element.textContent?.includes("Dock Beside Library"),
  );
}

async function toggleDock(): Promise<void> {
  const trigger = [...document.querySelectorAll("button")].find(
    (button) => button.getAttribute("aria-label") === "Note Options",
  );
  await act(async () => trigger?.click());
  await vi.waitFor(() => expect(dockItem()).toBeDefined());
  await act(async () => dockItem()?.click());
}

describe("note dock", () => {
  let host: HTMLDivElement;
  let root: Root;
  let writes: Array<{ id: string; markdown: string }>;

  beforeEach(() => {
    pool.clear();
    noteDock.undock();
    writes = [];
    bridge.use({
      tx: async () => {},
      query: {
        "saves.readNote": ({ id }) => ({
          ok: true,
          markdown: pool.get(id)?.description ?? "",
          frontmatter: "",
          path: null,
        }),
        "saves.writeNote": (input) => {
          writes.push({
            id: input.id,
            markdown: "markdown" in input ? input.markdown : input.source,
          });
          return { ok: true };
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
    noteDock.undock();
    pool.clear();
  });

  it("is absent while no Note is docked", async () => {
    await act(async () => root.render(<NoteDock />));
    expect(pane()).toBeNull();
    expect(host.childElementCount).toBe(0);
  });

  it("docks the open Note from its toolbar and undocks it again", async () => {
    const save = noteSave("a", "Draft");
    pool.upsert(save);
    await act(async () =>
      root.render(
        <>
          <NoteViewer save={save} />
          <NoteDock />
        </>,
      ),
    );
    expect(pane()).toBeNull();
    expect(editors()).toHaveLength(1);

    await toggleDock();
    expect(noteDock.get()).toBe("a");
    expect(paneTitle()).toBe("Draft");
    expect(pane()?.textContent).toContain("Draft body");
    expect(editors()).toHaveLength(1);
    expect(pane()?.contains(editors()[0] ?? null)).toBe(true);
    expect(host.textContent).toContain("Docked Beside Library");

    await toggleDock();
    expect(noteDock.get()).toBeNull();
    expect(pane()).toBeNull();
    expect(editors()).toHaveLength(1);
  });

  it("keeps full editing in the pane", async () => {
    pool.upsert(noteSave("a", "Draft"));
    await act(async () => noteDock.dock("a"));
    await act(async () => root.render(<NoteDock />));
    const body = editors()[0];
    const editor = body ? getNearestEditorFromDOMNode(body) : null;
    expect(editor?.isEditable()).toBe(true);
    await act(async () => {
      editor?.update(() => {
        const paragraph = $createParagraphNode();
        paragraph.append($createTextNode("Written beside the Library"));
        $getRoot().clear();
        $getRoot().append(paragraph);
      });
    });
    await vi.waitFor(() =>
      expect(writes).toContainEqual({
        id: "a",
        markdown: "Written beside the Library",
      }),
    );
  });

  it("replaces the docked Note after flushing its pending write", async () => {
    pool.upsert(noteSave("a", "First"));
    pool.upsert(noteSave("b", "Second"));
    await act(async () => noteDock.dock("a"));
    await act(async () => root.render(<NoteDock />));
    const body = editors()[0];
    const editor = body ? getNearestEditorFromDOMNode(body) : null;
    await act(async () => {
      editor?.update(() => {
        const paragraph = $createParagraphNode();
        paragraph.append($createTextNode("Unsaved line"));
        $getRoot().clear();
        $getRoot().append(paragraph);
      });
    });
    expect(writes).toEqual([]);

    await act(async () => noteDock.dock("b"));
    expect(writes).toEqual([{ id: "a", markdown: "Unsaved line" }]);
    expect(paneTitle()).toBe("Second");
    expect(document.querySelectorAll("[data-note-dock]")).toHaveLength(1);
    expect(editors()).toHaveLength(1);
  });

  it("keeps one editing session when the viewer opens the docked Note", async () => {
    const save = noteSave("a", "Draft");
    pool.upsert(save);
    await act(async () => noteDock.dock("a"));
    await act(async () =>
      root.render(
        <>
          <NoteViewer save={save} />
          <NoteDock />
        </>,
      ),
    );
    expect(editors()).toHaveLength(1);
    expect(pane()?.contains(editors()[0] ?? null)).toBe(true);
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toContain("Docked Beside Library");

    const openHere = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Open Here",
    );
    await act(async () => openHere?.click());
    expect(pane()).toBeNull();
    expect(editors()).toHaveLength(1);
  });

  it("removes the pane when the docked Note is deleted", async () => {
    pool.upsert(noteSave("a", "Draft"));
    await act(async () => noteDock.dock("a"));
    await act(async () => root.render(<NoteDock />));
    expect(pane()).not.toBeNull();
    await act(async () => pool.delete("a"));
    expect(pane()).toBeNull();
    expect(noteDock.get()).toBeNull();
  });
});
