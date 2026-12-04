import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Source } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app, session } from "electron";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closeDb, getDb, getGlobalDb } from "../../../db";
import { invalidatePaths, resolvePaths } from "../../../paths";
import { SourceBusyError } from "../../pipeline/extractors/errors";
import { acquire, setSourceCooldown } from "../../pipeline/rate-governor";
import { governedSave } from "../../pipeline/request-pace";
import { claimDueTasks } from "../../pipeline/task-queue";
import { handleFailure } from "../../pipeline/task-settlement";
import { invalidatePrefs } from "../../prefs";
import { harvestUrl } from "../harvest-window/harvest";
import { captureFromSource } from "./capture";

/** Sources whose Saves read an API or a page without a harvest window, and the requests each Save costs. */
const SAVES: ReadonlyArray<{
  source: Source;
  sourceId: string;
  url: string;
  requests: number;
}> = [
  {
    source: "arena",
    sourceId: "1",
    url: "https://www.are.na/block/1",
    requests: 1,
  },
  {
    source: "bluesky",
    sourceId: "1",
    url: "https://bsky.app/profile/a.test/post/1",
    requests: 2,
  },
  {
    source: "pinterest",
    sourceId: "1",
    url: "https://www.pinterest.com/pin/1/",
    requests: 2,
  },
  {
    source: "reddit",
    sourceId: "a",
    url: "https://www.reddit.com/comments/a/",
    requests: 1,
  },
  {
    source: "savee",
    sourceId: "1",
    url: "https://savee.com/i/1",
    requests: 1,
  },
  {
    source: "substack",
    sourceId: "lenny.substack.com/p/post",
    url: "https://lenny.substack.com/p/post",
    requests: 2,
  },
  {
    source: "tumblr",
    sourceId: "1",
    url: "https://www.tumblr.com/reader/1",
    requests: 2,
  },
  {
    source: "vimeo",
    sourceId: "1",
    url: "https://vimeo.com/1",
    requests: 2,
  },
];

/** One reply that satisfies every Source; each reads only the fields it knows. */
const REPLY = JSON.stringify({
  id: 1,
  did: "did:plc:a",
  posts: [],
  jwt: "token",
  user: null,
  data: { children: [{ kind: "t3", data: { id: "a", permalink: "/a/" } }] },
});
const TUMBLR_HOME = `<script id="___INITIAL_STATE___">{"apiFetchStore":{"API_TOKEN":"token"}}</script>`;

const sqliteAvailable = (() => {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
})();

describe.skipIf(!sqliteAvailable)("single Save requests", () => {
  let directory = "";
  let sent: Array<string> = [];
  let ungoverned: Array<string> = [];
  let status = 200;
  let permits: Database.Statement | undefined;

  async function send(url: string): Promise<Response> {
    sent.push(url);
    if (sent.length > Number(permits?.get())) ungoverned.push(url);
    return new Response(
      url === "https://www.tumblr.com/" ? TUMBLR_HOME : REPLY,
      { status },
    );
  }

  /** Runs the real readers; a Save they can't read never reaches a harvest window. */
  function capture({ source, sourceId, url }: (typeof SAVES)[number]) {
    return captureFromSource(
      { source, sourceId, url, isSignedIn: async () => true },
      {
        partition: "persist:pond-test",
        request: send,
        harvest:
          source === "reddit"
            ? harvestUrl
            : async () => ({ ok: false, reason: "empty" }),
      },
    );
  }

  async function track(source: Source): Promise<void> {
    const { $raw } = await getDb();
    permits = $raw
      .prepare(
        `SELECT COUNT(*) FROM source_request_ledger WHERE source = '${source}'`,
      )
      .pluck();
  }

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-governed-saves-"));
    app.setPath("userData", directory);
    invalidatePrefs();
  });

  beforeEach(() => {
    invalidatePaths();
    resolvePaths(mkdtempSync(join(directory, "library-")));
    sent = [];
    ungoverned = [];
    status = 200;
    const jar = { fetch: send, setUserAgent: () => {} };
    Object.assign(session, { fromPartition: () => jar });
    /** The governor waits seconds between requests, so the clock jumps to each timer. */
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setTimerTickMode("nextTimerAsync");
  });

  afterEach(() => {
    vi.useRealTimers();
    closeDb();
  });

  /** The global database stays open for the whole file, and Windows can't delete an open file. */
  afterAll(async () => {
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    invalidatePrefs();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each(SAVES)("$source waits for its turn", async (save) => {
    await track(save.source);
    await capture(save).catch(() => null);
    expect(ungoverned).toEqual([]);
    expect(sent).toHaveLength(save.requests);
  });

  it.each(SAVES)("$source defers when a site answers 429", async (save) => {
    await track(save.source);
    status = 429;
    await expect(capture(save)).rejects.toBeInstanceOf(SourceBusyError);
    expect(sent).toHaveLength(1);
  });

  it.each(SAVES)("$source sends nothing while parked", async (save) => {
    await track(save.source);
    setSourceCooldown(save.source, 3_600_000);
    await expect(capture(save)).rejects.toBeInstanceOf(SourceBusyError);
    expect(sent).toEqual([]);
  });

  it("spaces out Saves harvested at the same time", async () => {
    const at: Array<number> = [];
    const read = () =>
      governedSave("cosmos", undefined, (pace) =>
        pace(async () => {
          at.push(Date.now());
          return new Response();
        }),
      );
    await acquire("cosmos");
    await Promise.all([read(), read()]);
    expect(Math.abs((at[1] ?? 0) - (at[0] ?? 0))).toBeGreaterThanOrEqual(1500);
  });

  it("keeps the task's attempts and the Source open after a refused turn", async () => {
    const { $raw } = await getDb();
    $raw
      .prepare(
        `INSERT INTO saves (id, source, source_id, url, status)
        VALUES ('save', 'behance', '1', 'https://example.com/1', 'ingesting')`,
      )
      .run();
    $raw
      .prepare(
        `INSERT INTO tasks (id, save_id, source, op, status, max_attempts, next_run_at)
        VALUES ('task', 'save', 'behance', 'harvest_metadata', 'pending', 1, 0)`,
      )
      .run();
    const [task] = await claimDueTasks({
      owner: "test",
      limit: 1,
      availableInteractive: 0,
      availableBackground: 1,
      availableByOp: { harvest_metadata: 1 },
    });
    if (!task) throw new Error("the task was not claimed");
    await handleFailure(task, new SourceBusyError());
    expect(
      $raw
        .prepare(
          `SELECT tasks.status, attempts, saves.status AS save
          FROM tasks INNER JOIN saves ON saves.id = save_id`,
        )
        .get(),
    ).toEqual({ status: "deferred", attempts: 0, save: "ingesting" });
    expect($raw.prepare("SELECT * FROM source_gates").all()).toEqual([]);
  });
});
