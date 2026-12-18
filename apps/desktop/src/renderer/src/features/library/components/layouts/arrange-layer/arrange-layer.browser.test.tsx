import { PrefsSchema } from "@pond/schema";
import type { QueryInput } from "@shared/query-contracts";
import { RouterContextProvider } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openLibraryAt } from "@/app/test/library-router";
import { LibraryGrid } from "@/features/library/components/layouts/grid";
import { SavePackedGrid } from "@/features/library/components/layouts/packed-grid";
import { packGrid } from "@/features/library/components/layouts/packing";
import {
  resetFilters,
  setSearchDraft,
  setSort,
} from "@/features/library/state/view-store";
import { endSaveDrag, LibraryGridProvider } from "@/features/saves";
import { beginSaveDrag } from "@/features/saves/lib/start-drag";
import { selection } from "@/features/saves/state/selection";
import { bridge } from "@/shared/test/pond-bridge";

const callbacks = {
  onClick: () => {},
  onPick: () => {},
  onAuxClick: () => {},
  onDoubleClick: () => {},
};

/** Three columns of 100 with a gap of 16. */
const pack = (ids: Array<string>) => packGrid(ids, 332, 100, 16, 0);

const line = () =>
  document
    .querySelector("[data-insertion-line]")
    ?.getAttribute("data-insertion-line") ?? null;

describe("dragging Saves in Custom Order", () => {
  let host: HTMLDivElement;
  let root: Root;
  let data: DataTransfer;
  const moves: Array<QueryInput<"folders.arrangeSaves">> = [];

  beforeEach(() => {
    moves.length = 0;
    bridge.use({
      query: {
        "settings.getPrefs": () =>
          PrefsSchema.parse({ folderViews: { f1: { pinnedIds: ["pin"] } } }),
        "folders.arrangeSaves": (input) => {
          moves.push(input);
          return { ok: true };
        },
      },
    });
    host = document.createElement("div");
    host.style.cssText = "position:fixed;top:0;left:0;width:400px";
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      endSaveDrag();
      selection.clear();
      resetFilters();
      setSort({ key: "savedAt", dir: "desc" });
    });
    await act(async () => root.unmount());
    host.remove();
  });

  async function open({
    path = "/folders/f1",
    sort = "manual",
    remaining = 0,
  } = {}) {
    const router = await openLibraryAt(path);
    await act(async () => setSort({ key: sort, dir: "desc" }));
    const rest = pack(["a", "b", "c", "d"]);
    await act(async () =>
      root.render(
        <RouterContextProvider router={router}>
          <LibraryGridProvider callbacks={callbacks} multiSelectActive={false}>
            <LibraryGrid.Root
              data-library-grid=""
              /** The Library claims every drop, so a Save dropped here can't navigate the window. */
              onDrop={(event) => event.preventDefault()}
            >
              <SavePackedGrid
                layout="grid"
                items={rest.items}
                totalHeight={rest.totalHeight}
                lead={pack(["pin"])}
                divider={<div style={{ height: 20 }}>Divider</div>}
                remaining={remaining}
              />
            </LibraryGrid.Root>
          </LibraryGridProvider>
        </RouterContextProvider>,
      ),
    );
  }

  async function drag(id: string) {
    data = new DataTransfer();
    await act(async () =>
      beginSaveDrag(id, { dataTransfer: data, preventDefault: () => {} }),
    );
  }

  /** The cards start under the pinned row and the divider. */
  async function send(
    type: "dragenter" | "dragover" | "dragleave" | "drop",
    x: number,
    y: number,
    init: DragEventInit = {},
  ) {
    const event = new DragEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y + 120,
      dataTransfer: data,
      ...init,
    });
    const grid = document.querySelector("[data-save-collection]");
    await act(async () => grid?.dispatchEvent(event));
    return event;
  }

  async function drop(x: number, y: number) {
    await send("dragover", x, y);
    await send("drop", x, y);
  }

  it("shows where the Saves would land and puts them there", async () => {
    await open();
    await drag("d");

    expect((await send("dragover", 120, 50)).defaultPrevented).toBe(true);
    expect(line()).toBe("before b");
    await drop(120, 50);

    expect(moves).toEqual([
      {
        folderId: "f1",
        saveIds: ["d"],
        target: { id: "b", place: "before" },
      },
    ]);
    expect(line()).toBeNull();
  });

  it("moves the whole selection, without the pinned Save in it", async () => {
    await open();
    await act(async () => selection.set(["d", "pin", "c"]));
    await drag("d");

    await drop(10, 50);

    expect(moves[0]?.saveIds.toSorted()).toEqual(["c", "d"]);
  });

  it("refuses a drop among the pinned Saves, where nothing would move, and below a Folder that is still loading", async () => {
    await open({ remaining: 40 });
    await drag("b");

    for (const [x, y] of [
      [50, -80],
      [120, 50],
      [50, 900],
    ] as const) {
      expect((await send("dragover", x, y)).defaultPrevented).toBe(false);
      expect(line()).toBeNull();
      await send("drop", x, y);
    }
    expect(moves).toEqual([]);
  });

  it("never moves a pinned Save", async () => {
    await open();
    await drag("pin");

    await drop(120, 50);

    expect(moves).toEqual([]);
  });

  it("hides the line once the drag leaves the window, not between two cards", async () => {
    await open();
    await drag("d");
    await send("dragover", 120, 50);

    await send("dragenter", 130, 50);
    await send("dragleave", 130, 50);
    expect(line()).toBe("before b");
    await send("dragleave", 0, 0);

    expect(line()).toBeNull();
  });

  it("leaves Shift to the file ring", async () => {
    await open();
    await drag("d");

    await send("dragover", 120, 50);
    expect(line()).toBe("before b");
    await send("dragover", 120, 50, { shiftKey: true });

    expect(line()).toBeNull();
  });

  it.each([
    { name: "another sort", options: { sort: "title" } },
    { name: "All Saves", options: { path: "/" } },
  ])("doesn't reorder in $name", async ({ options }) => {
    await open(options);
    await drag("d");

    expect((await send("dragover", 120, 50)).defaultPrevented).toBe(false);
    await drop(120, 50);

    expect(moves).toEqual([]);
  });

  it("doesn't reorder search results", async () => {
    await open();
    await act(async () => setSearchDraft("poster"));
    await drag("d");

    await drop(120, 50);

    expect(moves).toEqual([]);
  });
});
