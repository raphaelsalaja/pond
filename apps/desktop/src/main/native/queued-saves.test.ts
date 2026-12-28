import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CaptureWebDraft } from "@pond/schema/capture";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  drainQueuedSaves,
  REJECTED_DIR,
  REJECTED_LIMIT,
  watchQueuedSaves,
} from "./queued-saves";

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

    expect(count).toEqual({ taken: 2, waiting: 0 });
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

    expect(count).toEqual({ taken: 0, waiting: 1 });
    expect(await readdir(folder)).toEqual(["0000000000001-1.json"]);
  });

  it("sets aside a file that isn't a queued save, where it can be recovered, and takes the rest", async () => {
    await writeFile(join(folder, "0000000000001-1.json"), "{ not json");
    await writeFile(
      join(folder, "0000000000002-1.json"),
      JSON.stringify({ type: "hello" }),
    );
    const long = JSON.stringify({
      type: "capture.queue",
      draft: {
        id: "long",
        metadata: { title: "x".repeat(1001) },
        items: [{ kind: "url", url: "https://example.com/a" }],
      },
    });
    await writeFile(join(folder, "0000000000003-1.json"), long);
    await writeFile(
      join(folder, "0000000000004-1.json"),
      request("good", "https://example.com/a"),
    );
    const taken: Array<string> = [];

    expect(
      await drainQueuedSaves(folder, async (draft) => {
        taken.push(draft.id);
      }),
    ).toEqual({ taken: 1, waiting: 0 });
    expect(taken).toEqual(["good"]);
    expect(await readdir(folder)).toEqual([REJECTED_DIR]);
    expect((await readdir(join(folder, REJECTED_DIR))).sort()).toEqual([
      "0000000000001-1.json",
      "0000000000002-1.json",
      "0000000000003-1.json",
    ]);
    await expect(
      readFile(join(folder, REJECTED_DIR, "0000000000003-1.json"), "utf8"),
    ).resolves.toBe(long);
  });

  it("keeps only the newest rejected saves", async () => {
    await mkdir(join(folder, REJECTED_DIR));
    for (let index = 0; index < REJECTED_LIMIT; index++) {
      await writeFile(
        join(folder, REJECTED_DIR, `${String(index).padStart(13, "0")}-1.json`),
        "old",
      );
    }
    await writeFile(join(folder, "9000000000000-1.json"), "{ not json");

    await drainQueuedSaves(folder, async () => {});

    const kept = (await readdir(join(folder, REJECTED_DIR))).sort();
    expect(kept).toHaveLength(REJECTED_LIMIT);
    expect(kept[0]).toBe("0000000000001-1.json");
    expect(kept.at(-1)).toBe("9000000000000-1.json");
  });

  it("leaves a save it couldn't read this time and takes the rest", async () => {
    /** Reading a folder fails the way a file held by antivirus does: with an error, not with bad JSON. */
    await mkdir(join(folder, "0000000000001-1.json"));
    await writeFile(
      join(folder, "0000000000002-1.json"),
      request("good", "https://example.com/a"),
    );
    const taken: Array<string> = [];

    expect(
      await drainQueuedSaves(folder, async (draft) => {
        taken.push(draft.id);
      }),
    ).toEqual({ taken: 1, waiting: 1 });
    expect(taken).toEqual(["good"]);
    expect(await readdir(folder)).toEqual(["0000000000001-1.json"]);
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
    ).toEqual({ taken: 0, waiting: 0 });
    expect(taken).toEqual([]);
    expect(await readdir(folder)).toEqual([".0000000000001-1.tmp"]);
  });

  it("finds nothing when Pond has never had a queued save", async () => {
    await expect(
      drainQueuedSaves(join(folder, "missing"), async () => {}),
    ).resolves.toEqual({ taken: 0, waiting: 0 });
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

  it("tries a save the capture queue refused again, without waiting for another save", async () => {
    await writeFile(
      join(folder, "0000000000001-1.json"),
      request("refused", "https://example.com/a"),
    );
    const tries: Array<string> = [];

    const stop = await watchQueuedSaves(
      folder,
      async (draft) => {
        tries.push(draft.id);
        if (tries.length < 3) throw new Error("The Library isn't ready.");
      },
      { retryMs: 20, retryLimitMs: 40 },
    );
    try {
      expect(tries).toEqual(["refused"]);
      await vi.waitFor(async () => expect(await readdir(folder)).toEqual([]), {
        timeout: 5000,
      });
      expect(tries).toHaveLength(3);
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
