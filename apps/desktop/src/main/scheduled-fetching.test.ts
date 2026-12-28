import { describe, expect, it } from "vitest";
import { startScheduledFetching } from "./scheduled-fetching";
import type { ScheduledFetchingDeps } from "./scheduled-fetching";

function deps(overrides: Partial<ScheduledFetchingDeps> = {}) {
  const started: Array<string> = [];
  const step = (name: string) => () => {
    started.push(name);
  };
  const asyncStep = (name: string) => async () => {
    started.push(name);
  };
  const all: ScheduledFetchingDeps = {
    recoverInterruptedSyncs: async () => {
      started.push("recover");
      return [];
    },
    registerYtDlpUpdateCron: step("yt-dlp"),
    registerSyncCron: step("schedule"),
    registerListContinuationCron: step("continuation"),
    startStorageWatcher: asyncStep("storage guard"),
    startLaunchSync: async () => {
      started.push("launch fetch");
      return "started";
    },
    ...overrides,
  };
  return { all, started };
}

describe("startScheduledFetching", () => {
  it("clears interrupted runs, then starts every schedule and the launch fetch", async () => {
    const { all, started } = deps();
    await startScheduledFetching(all);
    expect(started).toEqual([
      "recover",
      "yt-dlp",
      "schedule",
      "continuation",
      "storage guard",
      "launch fetch",
    ]);
  });

  it("gives the storage guard its first reading before the launch fetch asks it", async () => {
    let guardReady = false;
    let askedWhenReady: boolean | null = null;
    const { all } = deps({
      startStorageWatcher: async () => {
        await Promise.resolve();
        guardReady = true;
      },
      startLaunchSync: async () => {
        askedWhenReady = guardReady;
        return "started";
      },
    });
    await startScheduledFetching(all);
    expect(askedWhenReady).toBe(true);
  });

  it("still starts the schedule when recovery or the storage guard fails", async () => {
    const { all, started } = deps({
      recoverInterruptedSyncs: async () => {
        throw new Error("settings unreadable");
      },
      startStorageWatcher: async () => {
        throw new Error("no snapshot");
      },
    });
    await startScheduledFetching(all);
    expect(started).toEqual([
      "yt-dlp",
      "schedule",
      "continuation",
      "launch fetch",
    ]);
  });

  it("doesn't fail when the launch fetch can't start", async () => {
    const { all } = deps({
      startLaunchSync: async () => {
        throw new Error("offline");
      },
    });
    await expect(startScheduledFetching(all)).resolves.toBeUndefined();
  });
});
