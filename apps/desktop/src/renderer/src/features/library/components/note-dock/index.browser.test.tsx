import { RouterProvider } from "@tanstack/react-router";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { getNearestEditorFromDOMNode } from "lexical";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLibraryTestRouter,
  currentLocation,
} from "@/app/test/library-router";
import type { LibraryTestRouter } from "@/app/test/library-router";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { SAVE_DRAG_TYPE } from "@/features/saves/lib/start-drag";
import { openSave } from "@/features/saves/navigation";
import { noteDock } from "@/features/saves/navigation";
import { useSave } from "@/features/saves/pool";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { NotePreview, TextViewer } from "@/features/saves/viewers";
import { bridge } from "@/shared/test/pond-bridge";
import { NoteDock, preloadDockedNote, useViewerSaveId } from "./index";

function noteSave(id: string, title: string, body = `${title} body`): Save {
  const save = normalise(
    SavePatchSchema.parse({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      title,
      description: body,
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

/** The Library's viewer and the pane beside it, as the Library page lays them out. */
function Library() {
  const save = useSave(useViewerSaveId());
  return (
    <>
      <div data-viewer="">
        {save ? <TextViewer key={save.id} save={save} /> : null}
      </div>
      <NoteDock />
    </>
  );
}

function viewer(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-viewer]");
}

function focusInPane(): boolean {
  return pane()?.contains(document.activeElement) ?? false;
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
          revision: null,
        }),
        "saves.writeNote": (input) => {
          writes.push({
            id: input.id,
            markdown: "markdown" in input ? input.markdown : input.source,
          });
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
    noteDock.undock();
    pool.clear();
  });

  it("is absent while no Note is docked", async () => {
    await act(async () => root.render(<NoteDock />));
    expect(pane()).toBeNull();
    expect(host.childElementCount).toBe(0);
  });

  async function renderLibrary(path: string): Promise<LibraryTestRouter> {
    const router = createLibraryTestRouter(path, { component: Library });
    /** The Library page loads the dock's viewer with the Save page. */
    await preloadDockedNote();
    await act(async () => {
      await router.load();
      root.render(<RouterProvider router={router} />);
    });
    return router;
  }

  it("docks the open Note from its toolbar, keeps the writer in it and undocks it again", async () => {
    pool.upsert(noteSave("a", "Draft"));
    const router = await renderLibrary("/?save=a");
    await vi.waitFor(() => expect(editors()).toHaveLength(1));
    expect(pane()).toBeNull();
    expect(viewer()?.contains(editors()[0] ?? null)).toBe(true);

    await toggleDock();
    expect(noteDock.get()).toBe("a");
    await vi.waitFor(() =>
      expect(currentLocation(router).search.save).toBeUndefined(),
    );
    expect(paneTitle()).toBe("Draft");
    expect(pane()?.textContent).toContain("Draft body");
    expect(editors()).toHaveLength(1);
    expect(pane()?.contains(editors()[0] ?? null)).toBe(true);
    await vi.waitFor(() => expect(focusInPane()).toBe(true));

    await toggleDock();
    expect(noteDock.get()).toBeNull();
    expect(pane()).toBeNull();
    expect(editors()).toHaveLength(0);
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

  it("focuses the pane when a link opens the docked Note in the viewer", async () => {
    pool.upsert(noteSave("a", "Draft"));
    await act(async () => noteDock.dock("a"));
    /** Even for a frame, the viewer never mounts a second session. */
    let most = 0;
    const watch = new MutationObserver(() => {
      most = Math.max(most, editors().length);
    });
    watch.observe(host, { childList: true, subtree: true });
    const router = await renderLibrary("/?save=a");
    await vi.waitFor(() =>
      expect(currentLocation(router).search.save).toBeUndefined(),
    );
    watch.disconnect();
    expect(most).toBe(1);
    expect(viewer()?.childElementCount).toBe(0);
    expect(editors()).toHaveLength(1);
    expect(pane()?.contains(editors()[0] ?? null)).toBe(true);
    await vi.waitFor(() => expect(focusInPane()).toBe(true));
    expect(host.textContent).not.toContain("Docked Beside Library");
  });

  it("opens other Saves beside the docked Note without remounting it", async () => {
    pool.upsert(noteSave("a", "Draft"));
    pool.upsert(noteSave("b", "Reference"));
    await act(async () => noteDock.dock("a"));
    const router = await renderLibrary("/");
    await vi.waitFor(() => expect(editors()).toHaveLength(1));
    const docked = editors()[0];

    await act(async () => openSave("b"));
    await vi.waitFor(() =>
      expect(currentLocation(router).search.save).toBe("b"),
    );
    await vi.waitFor(() => expect(editors()).toHaveLength(2));
    expect(viewer()?.textContent).toContain("Reference body");
    expect(pane()?.contains(docked ?? null)).toBe(true);

    viewer()?.querySelector<HTMLElement>('[aria-label="Note"]')?.focus();
    await act(async () => openSave("a"));
    expect(currentLocation(router).search.save).toBe("b");
    expect(editors()).toHaveLength(2);
    await vi.waitFor(() => expect(focusInPane()).toBe(true));
    expect(editors().filter((editor) => pane()?.contains(editor))).toEqual([
      docked,
    ]);
  });

  it.each([
    { at: "after the space", offset: "Before ".length },
    { at: "against the word", offset: "Before".length },
  ])(
    "writes a mention of each Save dropped into the pane $at",
    async ({ offset }) => {
      pool.upsert(noteSave("a", "Draft", "Before after"));
      pool.upsert(noteSave("b", "Harbour"));
      pool.upsert(noteSave("c", "Tide"));
      await act(async () => noteDock.dock("a"));
      await act(async () => root.render(<NoteDock />));
      const body = await vi.waitFor(() => {
        const editor = editors()[0];
        expect(editor?.textContent).toBe("Before after");
        return editor;
      });
      const text = [...(body?.querySelectorAll("span") ?? [])]
        .map((span) => span.firstChild)
        .find((node) => node?.nodeType === Node.TEXT_NODE);
      if (!text) throw new Error("Missing the Note's text");
      const range = document.createRange();
      range.setStart(text, offset);
      range.collapse(true);
      const caret = range.getClientRects()[0] ?? range.getBoundingClientRect();
      const point = {
        clientX: caret.left + 0.5,
        clientY: caret.top + caret.height / 2,
      };
      const data = new DataTransfer();
      data.setData(SAVE_DRAG_TYPE, "b,c,a");
      const fire = (type: string) =>
        body?.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: data,
            ...point,
          }),
        );

      await act(async () => {
        expect(fire("dragover")).toBe(false);
        expect(fire("drop")).toBe(false);
      });
      await vi.waitFor(() =>
        expect(writes).toContainEqual({
          id: "a",
          markdown:
            "Before [Harbour](pond://item/b) [Tide](pond://item/c) after",
        }),
      );
      expect(focusInPane()).toBe(true);
    },
  );

  it("previews the docked Note without a second writer", async () => {
    const save = noteSave("a", "Draft");
    pool.upsert(save);
    await act(async () => root.render(<NotePreview save={save} />));
    expect(host.querySelector("[data-tickable]")).not.toBeNull();
    await act(async () => noteDock.dock("a"));
    expect(host.querySelector("[data-tickable]")).toBeNull();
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
