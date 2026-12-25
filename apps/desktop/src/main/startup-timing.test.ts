import { setTimeout as sleep } from "node:timers/promises";
import type log from "electron-log/main.js";
import { afterEach, describe, expect, it } from "vitest";
import { labelWork } from "./lib/main-thread-work";
import { watchMainThreadStalls } from "./startup-timing";

const BLOCK_MS = 400;

function block(): void {
  const end = performance.now() + BLOCK_MS;
  while (performance.now() < end);
}

const stops: Array<() => void> = [];

/** Resolves with what the first stall logs. */
function nextStall() {
  const logged = Promise.withResolvers<Parameters<typeof log.warn>>();
  stops.push(
    watchMainThreadStalls({ warn: (...entry) => logged.resolve(entry) }),
  );
  return logged.promise;
}

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

const MESSAGE = "[pond perf] main thread blocked";
const anyMs = expect.any(Number);
const longMs = expect.toSatisfy((ms: number) => ms >= BLOCK_MS - 100);

describe("watchMainThreadStalls", () => {
  it("names synchronous work that finished before the probe fired", async () => {
    const stall = nextStall();

    labelWork("query:saves.list", block);

    expect(await stall).toEqual([
      MESSAGE,
      { ms: anyMs, work: { "query:saves.list": longMs } },
    ]);
  });

  it("names work that blocks after an await, not work that is only pending", async () => {
    const stall = nextStall();
    const pending = labelWork("job:sync-all", () => sleep(BLOCK_MS * 2));

    await labelWork("library:scan", async () => {
      await sleep(5);
      block();
    });

    expect(await stall).toEqual([
      MESSAGE,
      { ms: anyMs, work: { "library:scan": longMs } },
    ]);
    await pending;
  });

  it("charges nested work to its own label", async () => {
    const stall = nextStall();

    labelWork("ipc:pond:query", () => {
      labelWork("query:saves.list", block);
    });

    const logged = await stall;
    expect(logged).toEqual([
      MESSAGE,
      {
        ms: anyMs,
        work: expect.objectContaining({ "query:saves.list": longMs }),
      },
    ]);
    /** A busy machine can pause the outer label for a few milliseconds, so it may appear, but never with the block. */
    expect(logged).not.toEqual([
      MESSAGE,
      {
        ms: anyMs,
        work: expect.objectContaining({ "ipc:pond:query": longMs }),
      },
    ]);
  });

  it("logs only the length of an unlabelled stall", async () => {
    const stall = nextStall();
    labelWork("query:saves.list", () => {});

    block();

    expect(await stall).toEqual([MESSAGE, { ms: anyMs }]);
  });
});
