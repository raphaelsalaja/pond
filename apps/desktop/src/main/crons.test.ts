import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PREFS } from "@pond/schema/db";
import type { Prefs } from "@pond/schema/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLastFullFetch } from "./core/sync/last-full-fetch";
import { startLaunchSync } from "./core/sync/launch";
import type { LaunchSyncResult } from "./core/sync/launch";
import {
  announceSyncStop,
  cancelAllSyncs,
  subscribeToSyncStops,
} from "./core/sync/sync-status";
import { createSyncCronTick } from "./crons";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type Trigger = "launch" | "cron" | "manual";

let directory: string;
let library: string;
let online: boolean;
let blocked: boolean;
let prefs: Prefs;
let rounds: Array<{ trigger: Trigger; at: string }>;
let fetchTakes: number;
let fetching: { done: Promise<void>; end: () => void } | undefined;
let cronTicks: number;

const file = () => join(directory, `${library}.last-full-fetch`);

function setCron(cron: Partial<Prefs["sync"]["cron"]>, launch = false): void {
  prefs = {
    ...prefs,
    sync: { ...prefs.sync, launch, cron: { ...prefs.sync.cron, ...cron } },
  };
}

function setFetchOnThisDevice(fetchOnThisDevice: boolean): void {
  prefs = { ...prefs, system: { ...prefs.system, fetchOnThisDevice } };
}

function clock(time: Date): string {
  return time.toTimeString().slice(0, 5);
}

function savedAt(id = library): string | null {
  const path = join(directory, `${id}.last-full-fetch`);
  if (!existsSync(path)) return null;
  return clock(new Date(Number(readFileSync(path, "utf8"))));
}

/** Like `syncAllSources`, hands back the fetch in progress, and resolves whether or not it got through every Source. */
function fetchAll(trigger: Trigger): Promise<void> {
  if (fetching) return fetching.done;
  rounds.push({ trigger, at: clock(new Date()) });
  const { promise, resolve } = Promise.withResolvers<void>();
  const end = () => {
    fetching = undefined;
    resolve();
  };
  fetching = { done: promise, end };
  setTimeout(end, fetchTakes);
  return promise;
}

/** Opens Pond at an hour of 7 September and quits it after `openFor`, keeping only what is on disk. */
async function openPond(
  hour: number,
  openFor: number,
  whileOpen: (
    launchFetch: () => Promise<LaunchSyncResult>,
  ) => Promise<void> = async () => {},
): Promise<void> {
  vi.setSystemTime(new Date(2026, 8, 7, 0, hour * 60));
  const deps = {
    getPrefs: async () => prefs,
    isOnline: () => online,
    isBlocked: () => blocked,
  };
  const lastFullFetch = createLastFullFetch({
    file,
    isFetching: () => fetching !== undefined,
    onStop: subscribeToSyncStops,
    canFetch: () => online,
  });
  const tick = createSyncCronTick({
    ...deps,
    jitterMs: () => 5 * MINUTE,
    lastFullFetch,
    syncAll: async (globalDue) => {
      cronTicks += 1;
      if (globalDue) await fetchAll("cron");
    },
  });
  const launchFetch = () =>
    startLaunchSync({
      ...deps,
      syncAll: () => lastFullFetch.run(() => fetchAll("launch")),
      inLibrary: (run) => run(),
    });
  const timer = setInterval(() => void tick(), MINUTE);
  await launchFetch();
  await vi.advanceTimersByTimeAsync(openFor);
  await whileOpen(launchFetch);
  clearInterval(timer);
  vi.clearAllTimers();
  fetching = undefined;
}

beforeEach(() => {
  vi.useFakeTimers();
  directory = mkdtempSync(join(tmpdir(), "pond-crons-"));
  library = "library-a";
  online = true;
  blocked = false;
  rounds = [];
  cronTicks = 0;
  fetchTakes = MINUTE;
  fetching = undefined;
  prefs = DEFAULT_PREFS;
  setCron({ enabled: true, intervalHours: 12 });
});

afterEach(() => {
  vi.useRealTimers();
  rmSync(directory, { recursive: true, force: true });
});

describe("the fetch interval across launches", () => {
  it("fetches twice over four launches in a day", async () => {
    for (const hour of [8, 12, 16, 20]) await openPond(hour, 2 * HOUR);
    expect(rounds).toEqual([
      { trigger: "cron", at: "08:06" },
      { trigger: "cron", at: "20:11" },
    ]);
  });

  it("fetches once per launch with Fetch on Launch on", async () => {
    setCron({}, true);
    for (const hour of [8, 12, 16, 20]) await openPond(hour, 2 * HOUR);
    expect(rounds).toEqual([
      { trigger: "launch", at: "08:00" },
      { trigger: "launch", at: "12:00" },
      { trigger: "launch", at: "16:00" },
      { trigger: "launch", at: "20:00" },
    ]);
  });

  it("still lets Sources with their own interval run on each tick", async () => {
    await openPond(8, HOUR);
    cronTicks = 0;
    await openPond(10, 10 * MINUTE);
    expect(rounds).toHaveLength(1);
    expect(cronTicks).toBe(10);
  });

  it("fetches again once the interval has passed while Pond stays open", async () => {
    await openPond(0, 23 * HOUR);
    expect(rounds).toHaveLength(2);
  });

  it.each(["", "soon", "NaN", "-5"])(
    "fetches when the stored time reads %j",
    async (stored) => {
      writeFileSync(file(), stored);
      await openPond(8, HOUR);
      expect(rounds).toHaveLength(1);
    },
  );

  it("fetches once when the stored time is ahead of the clock", async () => {
    await openPond(20, HOUR);
    rounds = [];
    await openPond(8, 2 * HOUR);
    await openPond(11, HOUR);
    expect(rounds).toEqual([{ trigger: "cron", at: "08:06" }]);
  });

  it("keeps a time for each Library", async () => {
    await openPond(8, HOUR);
    library = "library-b";
    await openPond(9, HOUR);
    library = "library-a";
    await openPond(10, HOUR);
    expect(rounds.map(({ at }) => at)).toEqual(["08:06", "09:06"]);
  });

  it("drops a due run when a fetched Library opens during the wait", async () => {
    library = "library-b";
    await openPond(7, HOUR);
    library = "library-a";
    rounds = [];
    await openPond(8, 2 * MINUTE, async () => {
      library = "library-b";
      await vi.advanceTimersByTimeAsync(HOUR);
    });
    expect(rounds).toEqual([]);
  });

  it("measures a changed interval from the last fetch", async () => {
    await openPond(8, HOUR);
    setCron({ intervalHours: 6 });
    await openPond(12, HOUR);
    expect(rounds).toHaveLength(1);
    await openPond(15, HOUR);
    expect(rounds).toHaveLength(2);
  });

  it("keeps the last fetch while the schedule is off", async () => {
    await openPond(8, HOUR, async () => {
      setCron({ enabled: false });
      await vi.advanceTimersByTimeAsync(5 * MINUTE);
      setCron({ enabled: true });
      await vi.advanceTimersByTimeAsync(HOUR);
    });
    expect(rounds).toHaveLength(1);
  });

  it("fetches once per interval when the time can't be saved", async () => {
    rmSync(directory, { recursive: true });
    await openPond(8, 3 * HOUR);
    expect(rounds).toHaveLength(1);
  });
});

describe("a fetch still running", () => {
  beforeEach(() => {
    fetchTakes = 30 * MINUTE;
  });

  it("counts from when it started once it has finished", async () => {
    await openPond(8, 20 * MINUTE, async () => {
      expect(savedAt()).toBeNull();
      await vi.advanceTimersByTimeAsync(20 * MINUTE);
      expect(savedAt()).toBe("08:06");
    });
    await openPond(12, HOUR);
    expect(rounds).toHaveLength(1);
  });

  it.each([
    ["at once", async () => {}],
    [
      "after its fetches ended",
      async () => {
        announceSyncStop();
        fetching?.end();
        await vi.advanceTimersByTimeAsync(0);
      },
    ],
  ] satisfies Array<[string, () => Promise<void>]>)(
    "is due on the next launch when Pond quits %s",
    async (_name, quit) => {
      await openPond(8, 20 * MINUTE, quit);
      expect(savedAt()).toBeNull();
      await openPond(9, HOUR);
      expect(rounds.map(({ at }) => at)).toEqual(["08:06", "09:06"]);
    },
  );

  it("keeps the time of the last finished fetch when it is cut short", async () => {
    await openPond(0, HOUR);
    await openPond(13, 20 * MINUTE);
    expect(rounds).toHaveLength(2);
    expect(savedAt()).toBe("00:06");
  });

  it("does not repeat while Pond stays open after it was cut short", async () => {
    await openPond(8, 20 * MINUTE, async () => {
      cancelAllSyncs();
      fetching?.end();
      await vi.advanceTimersByTimeAsync(2 * HOUR);
    });
    expect(rounds).toHaveLength(1);
    expect(savedAt()).toBeNull();
  });

  it("saves nothing when it ends offline", async () => {
    await openPond(8, 20 * MINUTE, async () => {
      online = false;
      await vi.advanceTimersByTimeAsync(HOUR);
    });
    expect(rounds).toHaveLength(1);
    expect(savedAt()).toBeNull();
  });

  it("saves nothing for either Library when they switch", async () => {
    setCron({}, true);
    await openPond(8, 10 * MINUTE, async (launchFetch) => {
      cancelAllSyncs();
      library = "library-b";
      await launchFetch();
      await vi.advanceTimersByTimeAsync(20 * MINUTE);
      expect(rounds).toEqual([{ trigger: "launch", at: "08:00" }]);
      expect(savedAt("library-a")).toBeNull();
      expect(savedAt("library-b")).toBeNull();

      await vi.advanceTimersByTimeAsync(HOUR);
      expect(rounds).toHaveLength(2);
      expect(savedAt("library-a")).toBeNull();
      expect(savedAt("library-b")).toBe(rounds[1]?.at);
    });
  });

  it("shares one start time with a scheduled run that joins it", async () => {
    setCron({ intervalHours: 1 }, true);
    fetchTakes = 90 * MINUTE;
    await openPond(8, 80 * MINUTE, async () => {
      expect(rounds).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(11 * MINUTE);
      expect(savedAt()).toBe("08:00");
      await vi.advanceTimersByTimeAsync(98 * MINUTE);
      expect(rounds).toHaveLength(2);
      expect(savedAt()).toBe(rounds[1]?.at);
    });
  });

  it("does not follow or save a Fetch All started by hand", async () => {
    await openPond(8, 2 * MINUTE, async () => {
      void fetchAll("manual");
      await vi.advanceTimersByTimeAsync(2 * HOUR);
    });
    expect(rounds).toEqual([{ trigger: "manual", at: "08:02" }]);
    expect(savedAt()).toBeNull();
  });
});

describe("skipped runs", () => {
  const skips = {
    offline: [() => (online = false), () => (online = true)],
    "over the storage cap": [() => (blocked = true), () => (blocked = false)],
    "off on this computer": [
      () => setFetchOnThisDevice(false),
      () => setFetchOnThisDevice(true),
    ],
  } satisfies Record<string, [() => void, () => void]>;

  it.each(Object.entries(skips))(
    "stay due after a launch that was %s",
    async (_name, [skip, resume]) => {
      setCron({}, true);
      skip();
      await openPond(8, HOUR);
      expect(rounds).toEqual([]);
      setCron({}, false);
      resume();
      await openPond(9, HOUR);
      expect(rounds).toEqual([{ trigger: "cron", at: "09:06" }]);
    },
  );

  it.each(Object.entries(skips))(
    "stay due when Pond goes %s during the wait",
    async (_name, [skip, resume]) => {
      await openPond(8, 2 * MINUTE, async () => {
        skip();
        await vi.advanceTimersByTimeAsync(HOUR);
      });
      expect(rounds).toEqual([]);
      resume();
      await openPond(10, HOUR);
      expect(rounds).toEqual([{ trigger: "cron", at: "10:06" }]);
    },
  );
});

describe("calendar and recurring schedules", () => {
  const schedules = {
    calendar: { calendar: { kind: "daily", time: "09:00" } },
    recurrence: {
      recurrence: {
        startDate: "2026-09-01",
        every: 1,
        unit: "day",
        time: "09:00",
        days: [],
      },
    },
  } satisfies Record<string, Partial<Prefs["sync"]["cron"]>>;

  it.each(Object.entries(schedules))(
    "a %s run ignores a stored time and past deadlines",
    async (_name, cron) => {
      setCron(cron);
      writeFileSync(file(), String(new Date(2027, 0, 1).getTime()));
      await openPond(8, 2 * HOUR);
      expect(rounds).toEqual([{ trigger: "cron", at: "09:00" }]);
      await openPond(11, 2 * HOUR);
      expect(rounds).toHaveLength(1);
    },
  );
});
