import { describe, expect, it } from "vitest";
import {
  harvestShouldAdoptSave,
  harvestShouldIgnoreSave,
  harvestShouldReseedSave,
  harvestShouldRestoreSave,
} from "./harvest-policy";

describe("harvestShouldAdoptSave", () => {
  const connected = new Set(["current", "other"]);

  it("moves a disconnected account's save to the account that lists it", () => {
    expect(
      harvestShouldAdoptSave({ accountId: "removed" }, "current", connected),
    ).toBe(true);
  });

  it("keeps a disconnected account's Save when adoption is disabled", () => {
    expect(
      harvestShouldAdoptSave(
        { accountId: "removed" },
        "mymind-account",
        connected,
        false,
      ),
    ).toBe(false);
    expect(
      harvestShouldAdoptSave(
        { accountId: "removed" },
        "mymind-account",
        connected,
        true,
      ),
    ).toBe(true);
  });

  it("leaves saves owned by a connected account or by no account", () => {
    expect(
      harvestShouldAdoptSave({ accountId: "other" }, "current", connected),
    ).toBe(false);
    expect(
      harvestShouldAdoptSave({ accountId: "current" }, "current", connected),
    ).toBe(false);
    expect(
      harvestShouldAdoptSave({ accountId: null }, "current", connected),
    ).toBe(false);
  });

  it("does nothing outside an account sync", () => {
    expect(
      harvestShouldAdoptSave({ accountId: "removed" }, undefined, connected),
    ).toBe(false);
  });
});

describe("harvestShouldIgnoreSave", () => {
  it("ignores skipped and trashed saves", () => {
    expect(
      harvestShouldIgnoreSave({ status: "skipped", deletedAt: null }),
    ).toBe(true);
    expect(
      harvestShouldIgnoreSave({
        status: "failed",
        deletedAt: new Date(1),
      }),
    ).toBe(true);
    expect(harvestShouldIgnoreSave({ status: "failed", deletedAt: null })).toBe(
      false,
    );
  });
});

describe("harvestShouldRestoreSave", () => {
  it("restores a trashed save only for an interactive save", () => {
    const trashed = { status: "complete", deletedAt: new Date(1) } as const;
    expect(harvestShouldRestoreSave(trashed, true)).toBe(true);
    expect(harvestShouldRestoreSave(trashed, false)).toBe(false);
    expect(
      harvestShouldRestoreSave({ status: "complete", deletedAt: null }, true),
    ).toBe(false);
    expect(
      harvestShouldRestoreSave(
        { status: "skipped", deletedAt: new Date(1) },
        true,
      ),
    ).toBe(false);
  });
});

describe("harvestShouldReseedSave", () => {
  const now = Date.parse("2026-11-29T12:00:00Z");
  const staleCapture = {
    capture: { title: "post" },
    extractedAt: "2026-11-27T12:00:00Z",
  };
  const freshCapture = {
    capture: { title: "post" },
    extractedAt: "2026-11-29T11:00:00Z",
  };

  it("reseeds a live failed save", () => {
    expect(
      harvestShouldReseedSave(
        { status: "failed", deletedAt: null, rawJson: freshCapture },
        { retrying: false, now },
      ),
    ).toBe(true);
  });

  it("reseeds a save still retrying a failed task when its capture is missing or stale", () => {
    for (const rawJson of [null, staleCapture]) {
      expect(
        harvestShouldReseedSave(
          { status: "ingesting", deletedAt: null, rawJson },
          { retrying: true, now },
        ),
      ).toBe(true);
    }
  });

  it("leaves a retrying save that already holds a fresh capture to its own retries", () => {
    expect(
      harvestShouldReseedSave(
        { status: "ingesting", deletedAt: null, rawJson: freshCapture },
        { retrying: true, now },
      ),
    ).toBe(false);
  });

  it("leaves healthy, complete, skipped and trashed saves alone", () => {
    expect(
      harvestShouldReseedSave(
        { status: "ingesting", deletedAt: null, rawJson: null },
        { retrying: false, now },
      ),
    ).toBe(false);
    expect(
      harvestShouldReseedSave(
        { status: "complete", deletedAt: null, rawJson: null },
        { retrying: true, now },
      ),
    ).toBe(false);
    expect(
      harvestShouldReseedSave(
        { status: "skipped", deletedAt: null, rawJson: null },
        { retrying: true, now },
      ),
    ).toBe(false);
    expect(
      harvestShouldReseedSave(
        { status: "failed", deletedAt: new Date(1), rawJson: null },
        { retrying: true, now },
      ),
    ).toBe(false);
  });
});
