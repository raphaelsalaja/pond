import { describe, expect, it } from "vitest";
import { startUpkeep } from "./library-upkeep";
import type { UpkeepDeps } from "./library-upkeep";

function deps(overrides: Partial<UpkeepDeps> = {}) {
  const started: Array<string> = [];
  const step = (name: string) => () => {
    started.push(name);
  };
  const all: UpkeepDeps = {
    restoreInterruptedScreenshotThemes: async () => {
      started.push("themes");
    },
    registerTrashCron: step("trash"),
    registerInboxSnoozeCron: step("snooze"),
    registerShareLinkExpiryCron: step("share links"),
    registerCacheMaintenanceCron: step("caches"),
    ...overrides,
  };
  return { all, started };
}

describe("startUpkeep", () => {
  it("restores interrupted screenshot themes, then starts every schedule", async () => {
    const { all, started } = deps();
    await startUpkeep(all);
    expect(started).toEqual([
      "themes",
      "trash",
      "snooze",
      "share links",
      "caches",
    ]);
  });

  it("still starts the schedules when the theme restore fails", async () => {
    const { all, started } = deps({
      restoreInterruptedScreenshotThemes: async () => {
        throw new Error("journal unreadable");
      },
    });
    await startUpkeep(all);
    expect(started).toEqual(["trash", "snooze", "share links", "caches"]);
  });
});
