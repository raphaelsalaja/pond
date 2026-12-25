import { describe, expect, it, vi } from "vitest";
import { onPoolDirty, pool } from "@/features/saves/state/pool";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { onArrivals } from "./arrivals";
import { applyActionCoalesced } from "./sync-coalesce";

/** Coalesced actions flush on the next animation frame, ahead of any callback registered after them. */
function frame() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

const ARRIVAL = {
  modelName: "save",
  modelId: "arrival-1",
  action: "I",
  data: { id: "arrival-1", url: "https://x.com/c/status/3" },
} as const;

describe("applyActionCoalesced", () => {
  it("announces a new Save before it reaches the pool, and not one it already held", async () => {
    const heard: Array<{ ids: ReadonlyArray<string>; inPool: boolean }> = [];
    const stop = onArrivals((ids) =>
      heard.push({ ids, inPool: ids.some((id) => pool.get(id) !== undefined) }),
    );
    applyActionCoalesced(ARRIVAL);
    await frame();
    applyActionCoalesced(ARRIVAL);
    await frame();
    stop();
    expect(heard).toEqual([{ ids: ["arrival-1"], inPool: false }]);
  });

  it("removes every Save deleted in one frame in a single step", async () => {
    pool.clear();
    for (const id of ["one", "two", "kept"]) {
      pool.upsert(wireSave({ id }));
    }
    const heard: Array<ReadonlyArray<string>> = [];
    const stop = onPoolDirty((ids) => heard.push(ids));
    for (const id of ["one", "never-loaded", "two"]) {
      applyActionCoalesced({
        modelName: "save",
        modelId: id,
        action: "D",
        data: null,
      });
    }
    await frame();
    stop();
    expect(heard).toEqual([["one", "two"]]);
    expect(pool.snapshot().map((save) => save.id)).toEqual(["kept"]);
  });

  it("ignores an update for a save it has never seen", async () => {
    applyActionCoalesced({
      modelName: "save",
      modelId: "unknown-1",
      action: "U",
      data: { status: "ingesting" },
    });
    await frame();
    expect(pool.get("unknown-1")).toBeUndefined();
  });

  it("keeps an update that carries the row's identity", async () => {
    applyActionCoalesced({
      modelName: "save",
      modelId: "known-1",
      action: "U",
      data: {
        id: "known-1",
        url: "https://x.com/a/status/1",
        status: "ingesting",
      },
    });
    await frame();
    expect(pool.get("known-1")?.url).toBe("https://x.com/a/status/1");
  });

  it("merges onto a save it already holds", async () => {
    applyActionCoalesced({
      modelName: "save",
      modelId: "known-2",
      action: "I",
      data: { id: "known-2", url: "https://x.com/b/status/2", title: "Two" },
    });
    await frame();
    applyActionCoalesced({
      modelName: "save",
      modelId: "known-2",
      action: "U",
      data: { status: "complete" },
    });
    await frame();
    expect(pool.get("known-2")?.title).toBe("Two");
    expect(pool.get("known-2")?.status).toBe("complete");
  });

  it("refetches the tasks of a stopped save that is queued again", async () => {
    const task = {
      op: "harvest_metadata" as const,
      attempts: 0,
      maxAttempts: 5,
      lastError: null,
      nextRunAt: 0,
      updatedAt: 1,
    };
    const stopped = {
      id: "known-4",
      url: "https://example.com/stopped",
      status: "skipped" as const,
      tasks: [{ ...task, status: "cancelled" as const }],
    };
    bridge.use({
      query: {
        "saves.getMany": () => [
          wireSave({
            ...stopped,
            status: "ingesting",
            tasks: [{ ...task, status: "pending" }],
          }),
        ],
      },
    });
    applyActionCoalesced({
      modelName: "save",
      modelId: stopped.id,
      action: "I",
      data: stopped,
    });
    await frame();
    applyActionCoalesced({
      modelName: "save",
      modelId: stopped.id,
      action: "U",
      data: { status: "ingesting" },
    });
    await frame();
    await vi.waitFor(() => {
      expect(pool.get(stopped.id)?.tasks?.[0]?.status).toBe("pending");
    });
  });

  it("refetches the tasks of a save that stops between polls", async () => {
    const task = {
      op: "harvest_metadata" as const,
      attempts: 1,
      maxAttempts: 5,
      nextRunAt: 0,
      updatedAt: 1,
    };
    const row = wireSave({
      id: "known-3",
      url: "https://example.com/gone",
      status: "failed",
      tasks: [
        {
          ...task,
          status: "dead",
          lastError: "TerminalError: web fetch 404",
        },
      ],
    });
    bridge.use({ query: { "saves.getMany": () => [row] } });
    applyActionCoalesced({
      modelName: "save",
      modelId: "known-3",
      action: "I",
      data: {
        id: "known-3",
        url: "https://example.com/gone",
        status: "ingesting",
        tasks: [{ ...task, status: "running", lastError: null }],
      },
    });
    await frame();
    applyActionCoalesced({
      modelName: "save",
      modelId: "known-3",
      action: "U",
      data: { status: "failed" },
    });
    await frame();
    expect(window.pond.query).toHaveBeenCalledWith("saves.getMany", {
      ids: ["known-3"],
    });
    await vi.waitFor(() => {
      expect(pool.get("known-3")?.tasks?.[0]?.status).toBe("dead");
    });

    applyActionCoalesced({
      modelName: "save",
      modelId: "known-3",
      action: "U",
      data: { title: "Gone" },
    });
    await frame();
    expect(window.pond.query).toHaveBeenCalledTimes(1);
  });
});
