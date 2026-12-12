import { DEFAULT_PREFS } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { BackupSettings } from "./";

afterEach(() => {
  bridge.reset();
});

async function settle() {
  for (let tick = 0; tick < 5; tick++) {
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 0);
        }),
    );
  }
}

const ROOT = "/Users/me/Pond";

/** Sounds off, so the first backup's flourish doesn't reach for an audio device. */
const quiet: Prefs = {
  ...DEFAULT_PREFS,
  preferences: { ...DEFAULT_PREFS.preferences, soundsEnabled: false },
};

const prefs: Prefs = {
  ...quiet,
  storage: {
    ...DEFAULT_PREFS.storage,
    lastBackup: {
      path: "/Volumes/Backup/Pond",
      libraryRoot: ROOT,
      completedAt: "2026-12-01T10:00:00.000Z",
    },
  },
};

function snapshot(libraryRoot: string) {
  return {
    pondBytes: 0,
    breakdown: { items: 0, videoCache: 0, thumbs: 0, meta: 0, db: 0, other: 0 },
    deviceTotalBytes: 0,
    deviceFreeBytes: 0,
    deviceUsedByOthersBytes: 0,
    libraryRoot,
    computedAt: "2026-12-01T10:00:00.000Z",
  };
}

async function render() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  bridge.use({ query: { "transferJobs.list": () => [] } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <BackupSettings />
      </QueryClientProvider>,
    ),
  );
  return {
    host,
    cleanup: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
    },
  };
}

/**
 * Runs first: the prefs store subscribes to changes once per file, so only this test can push a
 * backup recorded by main.
 */
it("shows one Off row until the library has a backup, and Back Up Now makes one", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => quiet,
      "storage.snapshot": () => snapshot(ROOT),
      "library.backupTo": () => {
        bridge.emit("onPrefsChanged", prefs);
        return { ok: true, path: "/Volumes/Backup/Pond", copied: 3 };
      },
    },
  });
  const { host, cleanup } = await render();
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find(
      (entry) => entry.textContent === label,
    );
  try {
    await settle();
    expect(host.textContent).toContain("No Backup Yet");
    expect(
      host.querySelector("[data-status]")?.getAttribute("data-status"),
    ).toBe("off");
    expect(host.textContent).not.toContain("Last Backup");
    expect(button("Back Up")).toBeUndefined();

    await act(async () => button("Back Up Now")?.click());
    await settle();

    expect(host.textContent).not.toContain("No Backup Yet");
    expect(host.textContent).toContain("Last Backup");
    expect(host.textContent).toContain("Backup saved to");
    expect(button("Back Up")).toBeDefined();
  } finally {
    await cleanup();
  }
});

it("doesn't claim there's no backup while it's still checking", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs,
      "storage.snapshot": () => new Promise(() => {}),
    },
  });
  const { host, cleanup } = await render();
  try {
    await settle();
    expect(host.textContent).not.toContain("No Backup Yet");
    expect(host.textContent).toContain("Checking this library's backups.");
  } finally {
    await cleanup();
  }
});

it("shows the last backup of the open library", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs,
      "storage.snapshot": () => snapshot(ROOT),
    },
  });
  const { host, cleanup } = await render();
  try {
    await settle();
    expect(host.textContent).toContain("/Volumes/Backup/Pond");
  } finally {
    await cleanup();
  }
});

it("says so when it can't read the backup history", async () => {
  bridge.use({
    query: {
      "settings.getPrefs": () => prefs,
      "storage.snapshot": () => {
        throw new Error("Library unavailable");
      },
    },
  });
  const { host, cleanup } = await render();
  try {
    await settle();
    expect(host.textContent).toContain("Couldn't read this library's backups.");
  } finally {
    await cleanup();
  }
});
