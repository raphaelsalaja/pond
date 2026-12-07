import "@/app/effects/save-library-bridge";
import { PrefsSchema } from "@pond/schema";
import { isHTMLElement } from "@pond/ui/dom";
import type { BulkEdit } from "@shared/bulk-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { act, useLayoutEffect } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  createLibraryTestRouter,
  currentLocation,
} from "@/app/test/library-router";
import type { LibraryTestRouter } from "@/app/test/library-router";
import { currentReviewId } from "@/features/library/lib/review-queue";
import { folders } from "@/features/library/state/folders";
import {
  inboxReview,
  useInboxReview,
} from "@/features/library/state/inbox-review";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import {
  closeSave,
  openSave,
  resultNavigation,
  stepSave,
} from "@/features/saves/navigation";
import { pool } from "@/features/saves/state/pool";
import { selection } from "@/features/saves/state/selection";
import { ToastHost } from "@/shared/components/toast-host";
import { bridge } from "@/shared/test/pond-bridge";
import { InboxReview } from ".";

let host: HTMLDivElement;
let root: Root;
let router: LibraryTestRouter;

const bulkEdits: Array<BulkEdit> = [];
let pageQueries = 0;

function addInboxSave(
  id: string,
  title: string,
  inboxState: "review" | "processed" = "review",
) {
  const save = normalise(
    SavePatchSchema.parse({
      id,
      title,
      source: "local",
      url: `https://example.test/${id}`,
      files: [
        {
          kind: "original",
          path: `${id}.png`,
          sha256: `${id}-sha256`,
          size: 2048,
          mimeType: "image/png",
          width: 1600,
          height: 1000,
        },
      ],
    }),
  );
  if (!save) {
    throw new Error("Invalid Save fixture");
  }
  pool.upsert({ ...save, inboxState });
}

function keyCode(key: string): string {
  if (/^[a-z]$/i.test(key)) {
    return `Key${key.toUpperCase()}`;
  }
  return /^\d$/.test(key) ? `Digit${key}` : key;
}

function stage() {
  return document.querySelector('[aria-label="Review Inbox"]');
}

function topCard() {
  return stage()?.querySelector("[data-top]");
}

function progress() {
  return document.querySelector('[aria-live="polite"]')?.textContent;
}

async function mount(node: ReactNode = <InboxReview />) {
  router = createLibraryTestRouter("/inbox", { component: () => node });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () => {
    await router.load();
    root.render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  });
  await act(async () => {});
}

/** Before each paint of a review card, the Save it shows and the library selection. */
const reviewCommits: Array<{
  reviewed: string | null;
  selected: ReadonlyArray<string>;
}> = [];

function ReviewCommits() {
  const queue = useInboxReview();
  const reviewed = queue ? currentReviewId(queue) : null;
  useLayoutEffect(() => {
    if (topCard())
      reviewCommits.push({ reviewed, selected: selection.snapshot() });
  }, [reviewed]);
  return null;
}

function press(key: string) {
  stage()?.dispatchEvent(
    new KeyboardEvent("keydown", { key, code: keyCode(key), bubbles: true }),
  );
}

beforeEach(async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  bulkEdits.length = 0;
  pageQueries = 0;
  reviewCommits.length = 0;
  selection.clear();
  bridge.use({
    machinePace: async () => ({ thermal: "nominal", onBattery: false }),
    undo: async () => ({
      ok: true,
      step: null,
      canUndo: false,
      canRedo: false,
    }),
    undoStep: async () => ({ outcome: "done", canUndo: false, canRedo: true }),
    redoStep: async () => ({ outcome: "done", canUndo: true, canRedo: false }),
    query: {
      "folders.list": () => [
        {
          id: "folder",
          parentId: null,
          name: "Inspiration",
          color: null,
          sortOrder: 0,
          createdAt: new Date(0),
        },
        {
          id: "folder-2",
          parentId: null,
          name: "Reading",
          color: null,
          sortOrder: 1,
          createdAt: new Date(0),
        },
      ],
      "folders.memberships": () => [],
      "folders.fileFromInbox": () => ({ ok: true, undoId: "step-1" }),
      "tags.list": () => [],
      "settings.getPrefs": () => PrefsSchema.parse({}),
      "notifications.list": () => [],
      "saves.getMany": () => [],
      "saves.bulkEdit": (input) => {
        bulkEdits.push(input);
        return { changed: 1, undoId: "step-1" };
      },
      "saves.queryPage": () => {
        pageQueries += 1;
        return {
          ids: ["a", "b"],
          total: 2,
          nextCursor: null,
          libraryId: "library",
          revision: 0,
        };
      },
      "saves.sidebarCounts": () => ({
        library: 2,
        uncategorized: 2,
        untagged: 2,
        recentlyAdded: 2,
        recentlyUsed: 0,
        splitPosts: 0,
        notes: 0,
        textSaves: 0,
        inbox: 1,
        inboxSnoozed: 0,
        trash: 0,
        folders: {},
        foldersDownloading: {},
      }),
    },
  });
  addInboxSave("a", "First");
  addInboxSave("b", "Second");
  await folders.refresh();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  inboxReview.exit();
  resultNavigation.clearSource();
  pool.clear();
});

it("loads the Inbox into a full page with the next Save under the top card", async () => {
  await mount();
  expect(window.pond.query).toHaveBeenCalledWith(
    "saves.queryPage",
    expect.objectContaining({ scope: { inbox: "review" } }),
  );
  expect(progress()).toBe("1 / 2");
  expect(topCard()?.textContent).toContain("First");
  expect(stage()?.textContent).toContain("Second");

  await act(async () => press("ArrowDown"));
  expect(progress()).toBe("2 / 2");
  expect(topCard()?.textContent).toContain("Second");
});

it("selects the reviewed Save in the same commit that shows its card", async () => {
  await mount(
    <>
      <InboxReview />
      <ReviewCommits />
    </>,
  );
  await act(async () => press("ArrowDown"));
  expect(reviewCommits).toEqual([
    { reviewed: "a", selected: ["a"] },
    { reviewed: "b", selected: ["b"] },
  ]);
});

it("keeps with the right arrow and skips with the down arrow", async () => {
  await mount();
  await act(async () => press("ArrowRight"));
  expect(bulkEdits).toEqual([
    { ids: ["a"], operation: { kind: "inbox", state: "processed" } },
  ]);
  expect(progress()).toBe("2 / 2");
  expect(topCard()?.textContent).toContain("Second");

  await act(async () => press("ArrowDown"));
  expect(bulkEdits).toHaveLength(1);
  expect(stage()?.textContent).toContain("Review Complete");
  expect(stage()?.textContent).toContain("You kept 1 and skipped 1.");
});

it("trashes with the left arrow", async () => {
  await mount();
  await act(async () => press("ArrowLeft"));
  expect(bulkEdits).toEqual([{ ids: ["a"], operation: { kind: "trash" } }]);
  expect(progress()).toBe("2 / 2");
});

it("files into a recent folder and marks the Save processed in one step", async () => {
  await mount();
  await act(async () => press("1"));
  expect(window.pond.query).toHaveBeenCalledWith("folders.fileFromInbox", {
    saveIds: ["a"],
    folderIds: ["folder"],
  });
  expect(pool.get("a")?.inboxState).toBe("processed");
  expect(bulkEdits).toHaveLength(0);
  expect(progress()).toBe("2 / 2");

  await act(async () => press("z"));
  expect(progress()).toBe("1 / 2");
});

it("files into several folders chosen from the Folder picker", async () => {
  await mount();
  await act(async () => press("ArrowUp"));
  const picker = document.querySelector('[aria-label="Choose Folders"]');
  if (!picker) {
    throw new Error("Missing folder picker");
  }
  const button = (label: string) => {
    const found = [...picker.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === label,
    );
    if (!found) {
      throw new Error(`Missing ${label} button`);
    }
    return found;
  };
  const row = (name: string) => {
    const found = picker.querySelector(`[aria-label="${name}"]`);
    if (!isHTMLElement(found)) {
      throw new Error(`Missing ${name} row`);
    }
    return found;
  };

  const search = picker.querySelector('[aria-label="Search Folders"]');
  button("Select Multiple").focus();
  await act(async () => button("Select Multiple").click());
  expect(document.activeElement).toBe(search);
  button("Cancel").focus();
  await act(async () => button("Cancel").click());
  expect(document.activeElement).toBe(search);

  await act(async () => button("Select Multiple").click());
  await act(async () => row("Inspiration").click());
  await act(async () => row("Reading").click());
  expect(progress()).toBe("1 / 2");
  await act(async () => button("Add to 2 Folders").click());

  expect(window.pond.query).toHaveBeenCalledWith("folders.fileFromInbox", {
    saveIds: ["a"],
    folderIds: ["folder", "folder-2"],
  });
  expect(pool.get("a")?.inboxState).toBe("processed");
  await expect
    .poll(() => document.querySelector('[aria-label="Choose Folders"]'))
    .toBeNull();
  expect(progress()).toBe("2 / 2");
  expect(topCard()?.textContent).toContain("Second");
});

it("rewinds to the Save whose change the toast undid", async () => {
  await mount(
    <>
      <InboxReview />
      <ToastHost />
    </>,
  );
  await act(async () => press("p"));
  expect(progress()).toBe("2 / 2");

  const undo = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Undo",
  );
  if (!undo) {
    throw new Error("Missing Undo toast");
  }
  undo.focus();
  await act(async () => undo.click());
  expect(progress()).toBe("1 / 2");
  expect(topCard()?.textContent).toContain("First");
  expect(document.activeElement).toBe(stage());
});

it("keeps the review position when a Save preview opens and closes", async () => {
  await mount();
  await act(async () => press("ArrowDown"));
  expect(progress()).toBe("2 / 2");
  expect(topCard()?.textContent).toContain("Second");
  const queries = pageQueries;

  await act(async () => openSave("b"));
  expect(stage()).toBeNull();

  await act(async () => closeSave());
  expect(progress()).toBe("2 / 2");
  expect(topCard()?.textContent).toContain("Second");
  expect(pageQueries).toBe(queries);
});

it("closes on Escape and returns to the Library", async () => {
  await mount();
  await act(async () => press("Escape"));
  expect(currentLocation(router).pathname).toBe("/");
  expect(stage()).toBeNull();
});

it("steps the Save viewer through the review queue and lands the deck where it stopped", async () => {
  resultNavigation.setSource({ key: "grid", ids: ["x", "b", "a"] });
  await mount();
  expect(progress()).toBe("1 / 2");

  await act(async () => openSave("a"));
  expect(resultNavigation.indexOf("a")).toBe(0);
  expect(resultNavigation.total()).toBe(2);

  await act(async () => {
    const moved = new Promise<void>((resolve) => {
      const stop = router.history.subscribe(() => {
        stop();
        resolve();
      });
    });
    stepSave("a", 1);
    await moved;
  });
  expect(currentLocation(router).search).toMatchObject({ save: "b" });

  await act(async () => closeSave());
  expect(progress()).toBe("2 / 2");
  expect(topCard()?.textContent).toContain("Second");
});

it("drops a Save processed from the viewer out of the queue it steps through", async () => {
  await mount();
  await act(async () => openSave("a"));
  expect(resultNavigation.indexOf("b")).toBe(1);

  await act(async () => addInboxSave("a", "First", "processed"));
  expect(resultNavigation.indexOf("a")).toBe(-1);
  expect(resultNavigation.indexOf("b")).toBe(0);
});

it("hands previous and next back when review closes", async () => {
  await mount();
  expect(resultNavigation.key()).toBe("inbox-review:review");

  await act(async () => press("Escape"));
  expect(resultNavigation.key()).toBeUndefined();
  expect(resultNavigation.total()).toBe(0);
});
