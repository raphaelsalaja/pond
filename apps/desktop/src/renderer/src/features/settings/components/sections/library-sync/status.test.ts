import type { LibrarySyncStatus } from "@shared/library-sync-contracts";
import { describe, expect, it } from "vitest";
import { progressLine, statusCopy } from "./status";

const base: LibrarySyncStatus = {
  state: "off",
  service: "bucket",
  bucket: "pond",
  endpoint: null,
  lastSyncedAt: null,
  progress: null,
  error: null,
  blockedBy: null,
  join: null,
};

describe("statusCopy", () => {
  it("says how far a sync has got", () => {
    expect(
      progressLine({ phase: "receiving", done: 1200, total: 4000 }),
    ).toMatch(/^Receiving 1,200 of 4,000 files$/);
    expect(
      statusCopy({
        ...base,
        state: "syncing",
        progress: { phase: "sending", done: 0, total: 1 },
      }),
    ).toEqual({ title: "Syncing", line: "Sending 0 of 1 file" });
  });

  it("names the cloud drive that blocks sync", () => {
    expect(
      statusCopy({ ...base, state: "blocked", blockedBy: "iCloud Drive" }),
    ).toMatchObject({
      title: "This Library Is in iCloud Drive",
      error: true,
    });
    expect(
      statusCopy({ ...base, state: "blocked", blockedBy: "copy" }).title,
    ).toBe("Sync Is Off for This Copy");
  });

  it("keeps the bucket's error and says when it retries", () => {
    const copy = statusCopy({
      ...base,
      state: "error",
      error: "The bucket answered 500.",
    });
    expect(copy.line).toBe(
      "The bucket answered 500. Pond tries again in a few minutes.",
    );
    expect(statusCopy({ ...base, state: "idle" }).line).toBe("Not synced yet.");
  });
});
