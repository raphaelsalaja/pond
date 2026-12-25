import type { WireSyncAction } from "@shared/wire";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearRecents, useTrackVisit } from "@/features/saves";
import { bridge } from "@/shared/test/pond-bridge";
import { useSidebarCounts } from "./use-sidebar-counts";

let root: Root;
/** The recent Saves each count was asked for, oldest first. */
let asked: Array<ReadonlyArray<string>>;

function Sidebar({ open }: { open: string }) {
  useTrackVisit(open);
  return useSidebarCounts().recentlyUsed;
}

function show(open: string): Promise<void> {
  return act(async () => root.render(<Sidebar open={open} />));
}

beforeEach(async () => {
  asked = [];
  bridge.use({
    query: {
      "saves.sidebarCounts": (input) => {
        const recentIds = input?.recentIds ?? [];
        asked.push(recentIds);
        return {
          library: 3,
          uncategorized: 0,
          untagged: 0,
          recentlyAdded: 0,
          recentlyUsed: recentIds.length,
          splitPosts: 0,
          notes: 0,
          inbox: 0,
          inboxSnoozed: 0,
          trash: 0,
          folders: {},
          foldersDownloading: {},
        };
      },
    },
  });
  clearRecents();
  vi.useFakeTimers();
  root = createRoot(document.createElement("div"));
  await show("a");
  await act(() => vi.advanceTimersByTimeAsync(1000));
  asked = [];
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  clearRecents();
});

it("counts once, a moment after stepping through several Saves", async () => {
  await show("b");
  await show("c");
  expect(asked).toEqual([]);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(asked).toEqual([["c", "b", "a"]]);
});

async function write(data: WireSyncAction["data"]): Promise<void> {
  await act(async () => {
    bridge.emit("onSyncAction", {
      id: 1,
      batchId: null,
      modelName: "save",
      modelId: "a",
      action: "U",
      data,
      actor: "system",
      actorReason: null,
      createdAt: 0,
    });
    await vi.advanceTimersByTimeAsync(1000);
  });
}

it("counts again when a Save changes, but not when background indexing writes to one", async () => {
  await write({ embedding: [1], embeddingModel: "model" });
  await write({ caption: "A pond", captionModel: "model" });
  expect(asked).toEqual([]);
  await write({ tags: ["water"] });
  expect(asked).toEqual([["a"]]);
});
