import { describe, expect, it } from "vitest";
import { startServerBackgroundWork } from "./server-background-work";
import type { ServerBackgroundDeps } from "./server-background-work";

function deps(overrides: Partial<ServerBackgroundDeps> = {}) {
  const started: Array<string> = [];
  const step = (name: string) => () => {
    started.push(name);
  };
  const asyncStep = (name: string) => async () => {
    started.push(name);
  };
  const all: ServerBackgroundDeps = {
    applySavedProxy: asyncStep("proxy"),
    openIndex: asyncStep("index"),
    reportStatus: async (mayFetch) => {
      started.push(mayFetch ? "status" : "status, not fetching");
    },
    watchLibraryFolder: step("folder watch"),
    recordLibrary: asyncStep("record"),
    startQueue: step("queue"),
    startLibraryBackgroundWork: asyncStep("library work"),
    startUpkeep: asyncStep("upkeep"),
    takeQueuedSaves: asyncStep("queued saves"),
    listenForLocalEdits: asyncStep("local edits"),
    startScheduledFetching: asyncStep("scheduled fetching"),
    ...overrides,
  };
  return { all, started };
}

describe("startServerBackgroundWork", () => {
  it("applies the saved proxy first, then starts scheduled fetching once the index and the queue are up", async () => {
    const { all, started } = deps();
    await startServerBackgroundWork({ fetch: true }, all);
    expect(started).toEqual([
      "proxy",
      "index",
      "status",
      "folder watch",
      "record",
      "queue",
      "library work",
      "upkeep",
      "queued saves",
      "local edits",
      "scheduled fetching",
    ]);
  });

  it("leaves scheduled fetching off for a server started with --no-fetch", async () => {
    const { all, started } = deps();
    await startServerBackgroundWork({ fetch: false }, all);
    expect(started).not.toContain("scheduled fetching");
    expect(started).toContain("status, not fetching");
    expect(started).toContain("queue");
    expect(started).toContain("upkeep");
  });

  it("takes the browser extension's queued saves once the queue that fetches them is up, even with --no-fetch", async () => {
    const { all, started } = deps();
    await startServerBackgroundWork({ fetch: false }, all);
    expect(started.indexOf("queued saves")).toBeGreaterThan(
      started.indexOf("queue"),
    );
  });

  it("keeps going when the queued saves can't be taken", async () => {
    const { all, started } = deps({
      takeQueuedSaves: async () => {
        throw new Error("no folder");
      },
    });
    await startServerBackgroundWork({ fetch: true }, all);
    expect(started).toContain("scheduled fetching");
  });

  it("keeps going when the Library can't be recorded", async () => {
    const { all, started } = deps({
      recordLibrary: async () => {
        throw new Error("read-only");
      },
    });
    await startServerBackgroundWork({ fetch: true }, all);
    expect(started).toContain("scheduled fetching");
  });

  it("starts nothing when the index can't open", async () => {
    const { all, started } = deps({
      openIndex: async () => {
        throw new Error("locked");
      },
    });
    await expect(
      startServerBackgroundWork({ fetch: true }, all),
    ).rejects.toThrow("locked");
    expect(started).toEqual(["proxy"]);
  });

  it("still serves the Library when the saved proxy can't be applied", async () => {
    const { all, started } = deps({
      applySavedProxy: async () => {
        throw new Error("bad proxy rules");
      },
    });
    await startServerBackgroundWork({ fetch: true }, all);
    expect(started).toContain("queue");
    expect(started).toContain("scheduled fetching");
  });

  it("still serves the Library when its status can't be read", async () => {
    const { all, started } = deps({
      reportStatus: async () => {
        throw new Error("holder unreadable");
      },
    });
    await startServerBackgroundWork({ fetch: true }, all);
    expect(started).toContain("queue");
  });

  it("listens for local edits even with --no-fetch, and serves without them when the socket can't open", async () => {
    const quiet = deps();
    await startServerBackgroundWork({ fetch: false }, quiet.all);
    expect(quiet.started).toContain("local edits");

    const { all, started } = deps({
      listenForLocalEdits: async () => {
        throw new Error("EADDRINUSE");
      },
    });
    await startServerBackgroundWork({ fetch: true }, all);
    expect(started).toContain("scheduled fetching");
  });
});
