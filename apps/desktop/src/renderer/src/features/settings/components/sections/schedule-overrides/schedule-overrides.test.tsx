/** Verifies Source Overrides rows and direct links on Settings > Schedule. */
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  scheduleOverrideDescription,
  scheduleOverrides,
} from "@/features/settings/lib/schedule-overrides";
import { setAppRouter } from "@/shared/lib/app-router";
import { settingsDialog } from "@/shared/state/settings-dialog";
import { bridge } from "@/shared/test/pond-bridge";
import { ScheduleSourceOverrides } from ".";

function accountRow(
  id: string,
  sync: { paused?: boolean; intervalHours?: number } = {},
  handle = "pond",
) {
  return {
    id,
    source: "twitter" as const,
    handle,
    identityKey: null,
    label: null,
    addedAt: "2026-10-20T00:00:00.000Z",
    sync: {
      lastSyncedAt: null,
      lastError: null,
      highWaterMark: null,
      lastFullSyncAt: null,
      knownCount: 0,
      runningSince: null,
      ...sync,
    },
    connected: true,
    syncing: false,
  };
}

function watchRow(
  id: string,
  sync: { paused?: boolean; intervalHours?: number } = {},
) {
  return {
    id,
    source: "youtube" as const,
    handle: "pond",
    kind: "channel" as const,
    label: null,
    avatarUrl: null,
    via: null,
    addedAt: "2026-10-20T00:00:00.000Z",
    sync: {
      lastSyncedAt: null,
      lastError: null,
      highWaterMark: null,
      lastFullSyncAt: null,
      knownCount: 0,
      runningSince: null,
      ...sync,
    },
    syncing: false,
  };
}

describe("schedule override rows", () => {
  it("collects overridden accounts and watches with their site and handle", () => {
    const overrides = scheduleOverrides(
      [
        accountRow("a-default"),
        accountRow("a-paused", { paused: true, intervalHours: 6 }, "@nweii"),
      ],
      [watchRow("w-custom", { intervalHours: 12 })],
    );
    expect(overrides).toEqual([
      {
        kind: "account",
        id: "a-paused",
        name: "Twitter (@nweii)",
        paused: true,
        intervalHours: 6,
      },
      {
        kind: "watch",
        id: "w-custom",
        name: "YouTube (@pond)",
        paused: false,
        intervalHours: 12,
      },
    ]);
  });

  it("describes paused and custom-interval overrides", () => {
    expect(
      scheduleOverrideDescription({
        kind: "account",
        id: "a1",
        name: "Twitter (@nweii)",
        paused: true,
        intervalHours: 3,
      }),
    ).toBe("Paused");
    expect(
      scheduleOverrideDescription({
        kind: "account",
        id: "a1",
        name: "Twitter (@nweii)",
        paused: false,
        intervalHours: 1,
      }),
    ).toBe("Every hour");
    expect(
      scheduleOverrideDescription({
        kind: "account",
        id: "a1",
        name: "Twitter (@nweii)",
        paused: false,
        intervalHours: 3,
      }),
    ).toBe("Every 3 hours");
    expect(
      scheduleOverrideDescription({
        kind: "watch",
        id: "w1",
        name: "YouTube (@pond)",
        paused: false,
        intervalHours: 24,
      }),
    ).toBe("Every day");
    expect(
      scheduleOverrideDescription({
        kind: "watch",
        id: "w1",
        name: "YouTube (@pond)",
        paused: false,
        intervalHours: 168,
      }),
    ).toBe("Every week");
  });
});

describe("ScheduleSourceOverrides", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    settingsDialog.close();
  });

  it("stays empty when every source follows the global schedule", async () => {
    bridge.use({
      query: {
        "accounts.list": () => ({ accounts: [accountRow("a-1")] }),
        "watches.list": () => ({ watches: [watchRow("w-1")] }),
      },
    });
    await act(async () => root.render(<ScheduleSourceOverrides />));
    expect(host.textContent).toBe("");
  });

  it("lists each overridden source and opens its schedule page while closing Settings", async () => {
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ["/settings/schedule"] }),
    });
    setAppRouter(router);
    settingsDialog.open("schedule", null);
    bridge.use({
      query: {
        "accounts.list": () => ({
          accounts: [accountRow("a-1", { intervalHours: 3 }, "@nweii")],
        }),
        "watches.list": () => ({
          watches: [watchRow("w-1", { paused: true })],
        }),
      },
    });
    await act(async () => root.render(<ScheduleSourceOverrides />));

    expect(host.textContent).toContain("Source Overrides");
    expect(host.textContent).toContain("Twitter (@nweii)");
    expect(host.textContent).toContain("Every 3 hours");
    expect(host.textContent).toContain("YouTube (@pond)");
    expect(host.textContent).toContain("Paused");

    const watchButton = [...host.querySelectorAll("button")].find((candidate) =>
      candidate.textContent?.includes("YouTube (@pond)"),
    );
    await act(async () => watchButton?.click());
    expect(settingsDialog.get().open).toBe(false);
    expect(router.history.location.href).toBe(
      "/sources/watch/w-1?page=schedule",
    );
  });
});
