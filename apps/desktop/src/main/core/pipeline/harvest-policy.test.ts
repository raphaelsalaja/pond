import { describe, expect, it } from "vitest";
import {
  harvestSeedRepeatsFailure,
  harvestShouldAdoptSave,
  harvestShouldIgnoreSave,
  harvestShouldReseedSave,
  harvestShouldRestoreSave,
  harvestShouldReviveSave,
  RESEED_FAILURE_BACKOFF_MS,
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
    const trashed = { deletedAt: new Date(1) };
    expect(harvestShouldRestoreSave(trashed, true)).toBe(true);
    expect(harvestShouldRestoreSave(trashed, false)).toBe(false);
    expect(harvestShouldRestoreSave({ deletedAt: null }, true)).toBe(false);
  });
});

describe("harvestShouldReviveSave", () => {
  it("revives a skipped save only when you save it yourself", () => {
    expect(harvestShouldReviveSave({ status: "skipped" }, true)).toBe(true);
    expect(harvestShouldReviveSave({ status: "skipped" }, false)).toBe(false);
    expect(harvestShouldReviveSave({ status: "failed" }, true)).toBe(false);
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

const now = Date.parse("2026-12-02T12:00:00.000Z");
const video = "https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/a.mp4";
const terminal = { terminal: true, failedAt: new Date(now - 60_000) };

function capture(...urls: Array<string>) {
  return {
    capture: {
      id: "1",
      source: "twitter" as const,
      url: "https://x.com/a/status/1",
      media: urls.map((url) => ({ url, type: "video" as const })),
    },
  };
}

function repeatsAfter(agoMs: number): boolean {
  return harvestSeedRepeatsFailure(
    { rawJson: capture(video) },
    { rawJson: capture(video) },
    { terminal: false, failedAt: new Date(now - agoMs) },
    now,
  );
}

interface FailedSave {
  status: "failed";
  deletedAt: null;
  rawJson: ReturnType<typeof capture> | null;
}

interface SaveFailure {
  terminal: boolean;
  failedAt: Date | null;
}

/** Hourly syncs over two days, each bringing the same Seed for a Save whose ingest fails after every reseed. */
function hourlySyncReseeds(failsTerminally: boolean): number {
  const save: FailedSave = {
    status: "failed",
    deletedAt: null,
    rawJson: null,
  };
  let failure: SaveFailure = { terminal: false, failedAt: null };
  let reseeds = 0;
  for (let sync = 0; sync < 48; sync += 1) {
    const at = now + sync * 60 * 60_000;
    const seed = { rawJson: capture(video) };
    if (
      harvestShouldReseedSave(save, { retrying: false, now: at }) &&
      !harvestSeedRepeatsFailure(save, seed, failure, at)
    ) {
      reseeds += 1;
      save.rawJson = seed.rawJson;
      failure = { terminal: failsTerminally, failedAt: new Date(at + 60_000) };
    }
  }
  return reseeds;
}

describe("harvestSeedRepeatsFailure", () => {
  it("keeps a terminally failed Save when the Seed brings the same media", () => {
    expect(
      harvestSeedRepeatsFailure(
        { rawJson: capture(video) },
        { rawJson: capture(video) },
        terminal,
        now,
      ),
    ).toBe(true);
    expect(
      harvestSeedRepeatsFailure(
        { rawJson: capture(video) },
        { rawJson: capture(video) },
        { terminal: true, failedAt: new Date(now - 30 * 24 * 60 * 60_000) },
        now,
      ),
    ).toBe(true);
  });

  it("reseeds when the Seed's media changed or the Save has no Capture", () => {
    expect(
      harvestSeedRepeatsFailure(
        { rawJson: capture(video) },
        { rawJson: capture("https://video.twimg.com/other.mp4") },
        terminal,
        now,
      ),
    ).toBe(false);
    expect(
      harvestSeedRepeatsFailure(
        { rawJson: capture(video) },
        { rawJson: capture(video, "https://pbs.twimg.com/media/b.jpg") },
        terminal,
        now,
      ),
    ).toBe(false);
    expect(
      harvestSeedRepeatsFailure(
        { rawJson: null },
        { rawJson: capture(video) },
        terminal,
        now,
      ),
    ).toBe(false);
  });

  it("treats a Seed with fewer media as nothing new, even when its URLs differ", () => {
    const stored = capture(video, "https://pbs.twimg.com/media/b.jpg");
    for (const seed of [
      capture(),
      capture(video),
      capture("https://video.twimg.com/other.mp4"),
    ]) {
      expect(
        harvestSeedRepeatsFailure(
          { rawJson: stored },
          { rawJson: seed },
          terminal,
          now,
        ),
      ).toBe(true);
    }
  });

  it("backs off for a day after a non-terminal failure", () => {
    expect(repeatsAfter(60_000)).toBe(true);
    expect(repeatsAfter(RESEED_FAILURE_BACKOFF_MS - 1)).toBe(true);
    expect(repeatsAfter(RESEED_FAILURE_BACKOFF_MS + 1)).toBe(false);
  });

  it("reseeds a Save that fails for good once, not on every sync", () => {
    expect(hourlySyncReseeds(true)).toBe(1);
  });

  it("reseeds a Save that keeps failing transiently once a day", () => {
    expect(hourlySyncReseeds(false)).toBe(2);
  });
});
