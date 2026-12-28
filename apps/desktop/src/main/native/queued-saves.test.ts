import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CaptureWebDraft } from "@pond/schema/capture";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drainQueuedSaves, watchQueuedSaves } from "./queued-saves";

let folder: string;

beforeEach(async () => {
  folder = join(await mkdtemp(join(tmpdir(), "pond-queued-")), "queued-saves");
  await mkdir(folder);
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

function request(id: string, url: string) {
  return JSON.stringify({
    type: "capture.queue",
    draft: { id, items: [{ kind: "url", url }] },
  });
}

describe("drainQueuedSaves", () => {
  it("hands each queued save to the capture queue in arrival order and deletes its file", async () => {
    await writeFile(
      join(folder, "0000000000002-7.json"),
      request("second", "https://example.com/b"),
    );
    await writeFile(
      join(folder, "0000000000001-9.json"),
      request("first", "https://example.com/a"),
    );
    const taken: Array<CaptureWebDraft> = [];

    const count = await drainQueuedSaves(folder, async (draft) => {
      taken.push(draft);
    });

    expect(count).toBe(2);
    expect(taken.map((draft) => draft.id)).toEqual(["first", "second"]);
    expect(taken[0]?.items).toEqual([
      { kind: "url", url: "https://example.com/a" },
    ]);
    expect(await readdir(folder)).toEqual([]);
  });

  it("keeps a save the capture queue refused, for the next run", async () => {
    await writeFile(
      join(folder, "0000000000001-1.json"),
      request("kept", "https://example.com/a"),
    );

    const count = await drainQueuedSaves(folder, async () => {
      throw new Error("The Library isn't ready.");
    });

    expect(count).toBe(0);
    expect(await readdir(folder)).toEqual(["0000000000001-1.json"]);
  });

  it("deletes a file that isn't a queued save and takes the rest", async () => {
    await writeFile(join(folder, "0000000000001-1.json"), "{ not json");
    await writeFile(
      join(folder, "0000000000002-1.json"),
      JSON.stringify({ type: "hello" }),
    );
    await writeFile(
      join(folder, "0000000000003-1.json"),
      request("good", "https://example.com/a"),
    );
    const taken: Array<string> = [];

    expect(
      await drainQueuedSaves(folder, async (draft) => {
        taken.push(draft.id);
      }),
    ).toBe(1);
    expect(taken).toEqual(["good"]);
    expect(await readdir(folder)).toEqual([]);
  });

  it("leaves a file the host is still writing", async () => {
    await writeFile(
      join(folder, ".0000000000001-1.tmp"),
      request("half", "https://example.com/a"),
    );
    const taken: Array<string> = [];

    expect(
      await drainQueuedSaves(folder, async (draft) => {
        taken.push(draft.id);
      }),
    ).toBe(0);
    expect(taken).toEqual([]);
    expect(await readdir(folder)).toEqual([".0000000000001-1.tmp"]);
  });

  it("finds nothing when Pond has never had a queued save", async () => {
    await expect(
      drainQueuedSaves(join(folder, "missing"), async () => {}),
    ).resolves.toBe(0);
  });

  it("takes each save once when two runs overlap", async () => {
    await writeFile(
      join(folder, "0000000000001-1.json"),
      request("once", "https://example.com/a"),
    );
    const taken: Array<string> = [];
    const accept = async (draft: CaptureWebDraft) => {
      taken.push(draft.id);
    };

    await Promise.all([
      drainQueuedSaves(folder, accept),
      drainQueuedSaves(folder, accept),
    ]);

    expect(taken).toEqual(["once"]);
  });
});

describe("watchQueuedSaves", () => {
  it("takes what waited while Pond was closed, then a save that lands while it runs", async () => {
    const missing = join(folder, "made-on-start");
    const taken: Array<string> = [];
    await mkdir(missing);
    await writeFile(
      join(missing, "0000000000001-1.json"),
      request("waited", "https://example.com/a"),
    );

    const stop = await watchQueuedSaves(missing, async (draft) => {
      taken.push(draft.id);
    });
    try {
      expect(taken).toEqual(["waited"]);
      await writeFile(
        join(missing, "0000000000002-1.json"),
        request("late", "https://example.com/b"),
      );
      await vi.waitFor(() => expect(taken).toEqual(["waited", "late"]), {
        timeout: 5000,
      });
    } finally {
      stop();
    }
  });

  it("makes the folder so the host has somewhere to write", async () => {
    const fresh = join(folder, "fresh");
    const stop = await watchQueuedSaves(fresh, async () => {});
    stop();
    await expect(readdir(fresh)).resolves.toEqual([]);
  });
});
