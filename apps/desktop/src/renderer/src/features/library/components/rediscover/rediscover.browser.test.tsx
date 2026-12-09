import { PrefsSchema } from "@pond/schema";
import { RouterProvider } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "@/app/effects/save-library-bridge";
import { currentLocation, openLibraryAt } from "@/app/test/library-router";
import type { LibraryTestRouter } from "@/app/test/library-router";
import { CommandMenuHost } from "@/features/library/components/command-menu";
import { commandMenu } from "@/features/library/state/command-menu";
import { folders } from "@/features/library/state/folders";
import { libraryChrome } from "@/features/library/state/library-chrome";
import { rediscover } from "@/features/library/state/rediscover";
import {
  showInspectorView,
  useInspectorView,
} from "@/features/saves/state/inspector-view";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { RediscoverDialog } from "./";

const TITLES = new Map([
  ["first", "Tide pool field notes"],
  ["second", "Kitchen shelf plans"],
]);

let host: HTMLDivElement;
let root: Root;
let router: LibraryTestRouter;
let picks: Array<string | null>;
let recentIds: Array<Array<string>>;
let calls: Array<[string, unknown]>;

const FOLDER = {
  id: "folder",
  parentId: null,
  name: "Inspiration",
  color: null,
  sortOrder: 0,
  createdAt: new Date(0),
};

const TAG = {
  id: "shoreline",
  name: "Shoreline",
  starred: false,
  archived: false,
  description: null,
  lastUsedAt: null,
  usageCount: 3,
  createdAt: new Date(0),
};

/** Stands in for the Details pane, which reads the same view. */
function InspectorViewProbe() {
  return <output data-inspector-view={useInspectorView()} />;
}

function inspectorView(): string | undefined {
  return document.querySelector<HTMLElement>("[data-inspector-view]")?.dataset
    .inspectorView;
}

beforeEach(async () => {
  localStorage.clear();
  picks = [];
  recentIds = [];
  showInspectorView("details");
  libraryChrome.setDetailsOpen(false);
  calls = [];
  bridge.use({
    query: {
      "settings.getPrefs": () => PrefsSchema.parse({}),
      "tags.list": () => [TAG],
      "tags.setForSave": (input) => {
        calls.push(["tags.setForSave", input]);
        return { ok: true };
      },
      "folders.list": () => [FOLDER],
      "folders.memberships": () => [],
      "folders.assign": (input) => {
        calls.push(["folders.assign", input]);
        return { ok: true, undoId: "step-1" };
      },
      "saves.bulkEdit": (input) => {
        calls.push(["saves.bulkEdit", input]);
        return { changed: 1, undoId: "step-1" };
      },
      "tagGroups.list": () => [],
      "saves.rediscover": (input) => {
        recentIds.push(input.recentIds);
        return { id: picks.shift() ?? null };
      },
      "saves.getMany": ({ ids }) =>
        ids.map((id) =>
          wireSave({ id, title: TITLES.get(id), mediaType: "text" }),
        ),
    },
  });
  router = await openLibraryAt("/", {
    component: () => (
      <>
        <CommandMenuHost />
        <RediscoverDialog />
        <InspectorViewProbe />
      </>
    ),
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<RouterProvider router={router} />));
  await folders.refresh();
});

afterEach(async () => {
  await act(async () => rediscover.close());
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
});

function dialog(): HTMLElement | null {
  return document.querySelector('[role="dialog"][aria-label="Rediscover"]');
}

async function runCommand() {
  await act(async () => commandMenu.open());
  await act(async () => userEvent.keyboard("rediscover{Enter}"));
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
}

it("opens from the command menu and swaps the Save without moving focus", async () => {
  picks = ["first", "second"];
  await runCommand();
  expect(dialog()?.textContent).toContain("Tide pool field notes");
  await vi.waitFor(() =>
    expect(document.activeElement?.textContent).toBe("Show Another"),
  );

  await act(async () => userEvent.keyboard("{Enter}"));
  await vi.waitFor(() =>
    expect(dialog()?.textContent).toContain("Kitchen shelf plans"),
  );
  expect(dialog()?.textContent).not.toContain("Tide pool field notes");
  expect(document.activeElement?.textContent).toBe("Show Another");
  expect(recentIds).toEqual([[], ["first"]]);
});

it("remembers what it showed after it closes with Escape", async () => {
  picks = ["first", "second"];
  await runCommand();
  await act(async () => userEvent.keyboard("{Escape}"));
  await vi.waitFor(() => expect(dialog()).toBeNull());

  await runCommand();
  expect(recentIds).toEqual([[], ["first"]]);
});

it("opens the Save it shows", async () => {
  picks = ["first"];
  await runCommand();
  const open = dialog()?.querySelector('[aria-label="Open Save"]');
  if (!open) throw new Error("Missing Open Save");
  await act(async () => userEvent.click(open));
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(currentLocation(router).search).toMatchObject({ save: "first" });
});

it("says so instead of opening when no Save is old enough", async () => {
  const add = vi.spyOn(toastManager, "add");
  await act(async () => rediscover.show());
  expect(dialog()).toBeNull();
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Nothing to rediscover yet" }),
  );
  add.mockRestore();
});

it("stays closed when Escape beats a slow pick", async () => {
  const pick = Promise.withResolvers<{ id: string }>();
  bridge.use({ query: { "saves.rediscover": () => pick.promise } });
  const showing = rediscover.show();
  rediscover.close();
  pick.resolve({ id: "first" });
  await act(async () => showing);
  expect(dialog()).toBeNull();
});

function relatedButton(): HTMLElement {
  const found = [...(dialog()?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === "Related",
  );
  if (!found) throw new Error("Missing Related");
  return found;
}

async function expectRelatedOpen(id: string) {
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(currentLocation(router).search).toMatchObject({ save: id });
  expect(inspectorView()).toBe("related");
  expect(libraryChrome.getState().detailsOpen).toBe(true);
}

it("opens Related Saves for the shown Save with a click", async () => {
  picks = ["first"];
  await runCommand();
  expect(inspectorView()).toBe("details");
  await act(async () => userEvent.click(relatedButton()));
  await expectRelatedOpen("first");
});

it("opens Related Saves from the keyboard, one Tab after Show Another", async () => {
  picks = ["first"];
  await runCommand();
  await vi.waitFor(() =>
    expect(document.activeElement?.textContent).toBe("Show Another"),
  );
  await act(async () => userEvent.keyboard("{Tab}"));
  expect(document.activeElement).toBe(relatedButton());
  await act(async () => userEvent.keyboard("{Enter}"));
  await expectRelatedOpen("first");
});

it("takes a page without Details over to the Library to show Related", async () => {
  picks = ["first"];
  await act(async () => router.navigate({ to: "/tags" }));
  await runCommand();
  await act(async () => userEvent.click(relatedButton()));
  await expectRelatedOpen("first");
  expect(currentLocation(router).pathname).toBe("/");
});

it("takes the shown Save to its place on the Explore map", async () => {
  picks = ["first"];
  await runCommand();
  const show = [...(dialog()?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === "Show in Explore",
  );
  if (!show) throw new Error("Missing Show in Explore");
  await act(async () => userEvent.click(show));
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(currentLocation(router).pathname).toBe("/explore");
  /** `save` would open the Save's details over the map; Explore has its own `focus`. */
  expect(currentLocation(router).search).toEqual({ focus: "first" });
});

function control(label: string): HTMLElement {
  const found = dialog()?.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}

function picker(label: string): HTMLElement | null {
  return document.querySelector(`[role="dialog"][aria-label="${label}"]`);
}

async function expectShowAnotherFocused() {
  await vi.waitFor(() =>
    expect(document.activeElement?.textContent).toBe("Show Another"),
  );
  expect(dialog()).not.toBeNull();
}

/** Show Another holds focus when Rediscover opens; the filing controls sit just before it. */
async function tabBackTo(label: string) {
  for (let step = 0; step < 4; step++) {
    if (document.activeElement === control(label)) return;
    await act(async () => userEvent.keyboard("{Shift>}{Tab}{/Shift}"));
  }
  expect(document.activeElement).toBe(control(label));
}

it("favorites the shown Save with a click and unfavorites it from the keyboard", async () => {
  picks = ["first"];
  await runCommand();
  await expectShowAnotherFocused();

  await act(async () => userEvent.click(control("Favorite")));
  await vi.waitFor(() =>
    expect(control("Favorite").getAttribute("aria-pressed")).toBe("true"),
  );
  expect(calls).toContainEqual([
    "saves.bulkEdit",
    expect.objectContaining({
      ids: ["first"],
      operation: { kind: "favorite", favorite: true },
    }),
  ]);
  await expectShowAnotherFocused();

  await tabBackTo("Favorite");
  await act(async () => userEvent.keyboard("{Enter}"));
  await vi.waitFor(() =>
    expect(control("Favorite").getAttribute("aria-pressed")).toBe("false"),
  );
  expect(calls).toContainEqual([
    "saves.bulkEdit",
    expect.objectContaining({
      operation: { kind: "favorite", favorite: false },
    }),
  ]);
  await expectShowAnotherFocused();
});

it("adds the shown Save to a folder with the mouse", async () => {
  picks = ["first"];
  await runCommand();
  await act(async () => userEvent.click(control("Add to Folder")));
  await vi.waitFor(() => expect(picker("Choose Folders")).not.toBeNull());
  const row = picker("Choose Folders")?.querySelector(
    '[aria-label="Inspiration"]',
  );
  if (!row) throw new Error("Missing folder row");
  await act(async () => userEvent.click(row));

  await vi.waitFor(() => expect(picker("Choose Folders")).toBeNull());
  expect(calls).toContainEqual([
    "folders.assign",
    { saveIds: ["first"], addIds: ["folder"], removeIds: [] },
  ]);
  await expectShowAnotherFocused();
});

it("adds the shown Save to a folder from the keyboard", async () => {
  picks = ["first"];
  await runCommand();
  await expectShowAnotherFocused();
  await tabBackTo("Add to Folder");
  await act(async () => userEvent.keyboard("{Enter}"));
  await vi.waitFor(() => expect(picker("Choose Folders")).not.toBeNull());
  await act(async () => userEvent.keyboard("insp{Enter}"));

  await vi.waitFor(() => expect(picker("Choose Folders")).toBeNull());
  expect(calls).toContainEqual([
    "folders.assign",
    { saveIds: ["first"], addIds: ["folder"], removeIds: [] },
  ]);
  await expectShowAnotherFocused();
});

it("tags the shown Save with the mouse", async () => {
  picks = ["first"];
  await runCommand();
  await act(async () => userEvent.click(control("Add Tags")));
  await vi.waitFor(() => expect(picker("Add Tags")).not.toBeNull());
  const row = [
    ...(picker("Add Tags")?.querySelectorAll(
      "[role=option], [role=treeitem]",
    ) ?? []),
  ].find((option) => option.textContent?.includes("Shoreline"));
  if (!row) throw new Error("Missing tag row");
  await act(async () => userEvent.click(row));
  await vi.waitFor(() =>
    expect(calls).toContainEqual([
      "tags.setForSave",
      { saveId: "first", tags: ["Shoreline"] },
    ]),
  );
  expect(picker("Add Tags")?.textContent).not.toContain("3");

  const overlay = dialog();
  if (!overlay) throw new Error("Missing Rediscover");
  await act(async () =>
    userEvent.click(overlay, { position: { x: 40, y: 300 } }),
  );
  await vi.waitFor(() => expect(picker("Add Tags")).toBeNull());
  await expectShowAnotherFocused();
});

it("tags the shown Save from the keyboard and Escape only closes the picker", async () => {
  picks = ["second"];
  await runCommand();
  await expectShowAnotherFocused();
  await tabBackTo("Add Tags");
  await act(async () => userEvent.keyboard("{Enter}"));
  await vi.waitFor(() => expect(picker("Add Tags")).not.toBeNull());
  await act(async () => userEvent.keyboard("shore{Enter}"));
  await vi.waitFor(() =>
    expect(calls).toContainEqual([
      "tags.setForSave",
      { saveId: "second", tags: ["Shoreline"] },
    ]),
  );

  await act(async () => userEvent.keyboard("{Escape}"));
  await vi.waitFor(() => expect(picker("Add Tags")).toBeNull());
  await expectShowAnotherFocused();
});
