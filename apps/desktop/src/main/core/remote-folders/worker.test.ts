import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { RemoteFolderError } from "./types";
import type { RemoteFetch, RemoteFolderClient, RemoteItem } from "./types";
import { createRemoteImportWorker, forgetGivenUp } from "./worker";

let root = "";
let clock = 0;
let album: Array<{ id: string; version: string; name: string }> = [];
let imported: Array<{ name: string; contents: string; sourceId: string }> = [];
let reports: Array<{ name: string; ok: boolean }> = [];
let reads: Array<unknown> = [];
let listProblem: RemoteFolderError | null = null;
let refused = new Set<string>();

const client: RemoteFolderClient = {
  async describe() {
    return { name: "Screenshots" };
  },
  async list() {
    if (listProblem) throw listProblem;
    return {
      name: "Screenshots",
      items: album.map((file): RemoteItem => ({
        ...file,
        download: async () => ({
          url: `https://files.example/${file.id}/${file.version}`,
          hosts: /^files\.example$/,
        }),
      })),
    };
  },
};

let fetches: Array<string> = [];

const fetcher: RemoteFetch = async (url) => {
  const [id, version] = url.split("/").slice(-2);
  fetches.push(id ?? "");
  return refused.has(id ?? "")
    ? new Response("", { status: 410 })
    : new Response(`${id}@${version}`);
};

type Options = Parameters<typeof createRemoteImportWorker>[0];

/** A file that starts arriving and never ends, as on a connection that hangs. */
const hanging: RemoteFetch = async () =>
  new Response(new ReadableStream({ start() {} }));

function worker(key = "icloud-album:one", changes: Partial<Options> = {}) {
  return createRemoteImportWorker({
    key,
    client,
    checkpointPath: join(root, "auto-import-remote.json"),
    async ingest({ path, sourceId }) {
      imported.push({
        name: basename(path),
        contents: await readFile(path, "utf8"),
        sourceId,
      });
      return { ok: true, id: `save-${imported.length}` };
    },
    async report(entry) {
      reports.push({ name: entry.name, ok: entry.ok });
    },
    onRead(result) {
      reads.push(result);
    },
    fetch: fetcher,
    now: () => clock,
    checkEveryMs: 300_000,
    ...changes,
  });
}

type Remote = Awaited<ReturnType<typeof worker>>;

/** Each turn scans once and lets what it started in the background end, as a later tick would find it. */
async function turn(target: Remote) {
  await target.scan();
  await target.idle();
}

/** Enough turns to read the album and import `count` items: one to start each download, one to import it. */
async function scans(target: Remote, count: number) {
  for (let step = 0; step < count * 2; step += 1) await turn(target);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pond-remote-import-test-"));
  clock = 1_000_000;
  album = [
    { id: "a", version: "1", name: "one.png" },
    { id: "b", version: "1", name: "two.png" },
  ];
  imported = [];
  reports = [];
  reads = [];
  listProblem = null;
  refused = new Set();
  fetches = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it("imports what the album holds, one item a turn, then waits to look again", async () => {
  const remote = await worker();

  await turn(remote);
  expect(imported).toEqual([]);
  await scans(remote, 5);

  expect(imported.map(({ name, contents }) => ({ name, contents }))).toEqual([
    { name: "one.png", contents: "a@1" },
    { name: "two.png", contents: "b@1" },
  ]);
  expect(reports).toEqual([
    { name: "one.png", ok: true },
    { name: "two.png", ok: true },
  ]);
  expect(reads).toEqual([{ name: "Screenshots" }]);

  album.push({ id: "c", version: "1", name: "three.png" });
  clock += 299_000;
  await scans(remote, 3);
  expect(imported).toHaveLength(2);

  clock += 1000;
  await scans(remote, 3);
  expect(imported.map((item) => item.contents)).toEqual(["a@1", "b@1", "c@1"]);
});

it("never imports the same item twice, even when the album is added again", async () => {
  await scans(await worker(), 4);
  await scans(await worker(), 4);

  expect(imported).toHaveLength(2);
});

it("keeps each album's imports apart", async () => {
  await scans(await worker("icloud-album:one"), 4);
  await scans(await worker("google-drive:two"), 4);

  expect(imported).toHaveLength(4);
  expect(new Set(imported.map((item) => item.sourceId)).size).toBe(4);
  expect(
    JSON.parse(await readFile(join(root, "auto-import-remote.json"), "utf8")),
  ).toEqual({
    "icloud-album:one": { a: "1", b: "1" },
    "google-drive:two": { a: "1", b: "1" },
  });
});

it("imports an item again once its contents change", async () => {
  const remote = await worker();
  await scans(remote, 4);

  album = [{ id: "a", version: "2", name: "one.png" }, ...album.slice(1)];
  clock += 300_000;
  await scans(remote, 3);

  expect(imported.map((item) => item.contents)).toEqual(["a@1", "b@1", "a@2"]);
});

it("tells a failed download once and tries it again later", async () => {
  refused.add("a");
  const remote = await worker();
  await scans(remote, 4);

  expect(imported.map((item) => item.contents)).toEqual(["b@1"]);
  expect(reports).toEqual([
    { name: "one.png", ok: false },
    { name: "two.png", ok: true },
  ]);

  refused.clear();
  clock += 300_000;
  await scans(remote, 3);

  expect(imported.map((item) => item.contents)).toEqual(["b@1", "a@1"]);
  expect(reports.filter((entry) => !entry.ok)).toHaveLength(1);
});

it("says why the album can't be read and tries again sooner than usual", async () => {
  listProblem = new RemoteFolderError("not-public");
  const remote = await worker();
  await turn(remote);

  expect(reads).toEqual([{ problem: "not-public" }]);

  listProblem = null;
  clock += 59_000;
  await turn(remote);
  expect(reads).toHaveLength(1);

  clock += 1000;
  await scans(remote, 3);
  expect(reads).toEqual([{ problem: "not-public" }, { name: "Screenshots" }]);
  expect(imported).toHaveLength(2);
});

it("imports a file whose name is longer in bytes than a file name may be", async () => {
  const long = `${"截".repeat(120)}.png`;
  album = [{ id: "a", version: "1", name: long }];

  await scans(await worker(), 2);

  expect(imported.map((item) => item.contents)).toEqual(["a@1"]);
  expect(imported[0]?.name.endsWith("截.png")).toBe(true);
  expect(Buffer.byteLength(imported[0]?.name ?? "")).toBeLessThanOrEqual(255);
});

it("returns from a scan, and stops, while a download hangs", async () => {
  const remote = await worker("icloud-album:one", { fetch: hanging });

  for (let step = 0; step < 4; step += 1) await remote.scan();
  await remote.stop();

  expect(imported).toEqual([]);
  expect(reports).toEqual([]);
});

it("ends a download that stops arriving and tries it again later", async () => {
  album = [{ id: "a", version: "1", name: "one.png" }];
  const remote = await worker("icloud-album:one", {
    fetch: (url, init) =>
      clock > 1_000_000 ? fetcher(url, init) : hanging(url, init),
    stallMs: 20,
  });
  await scans(remote, 2);

  expect(reports).toEqual([{ name: "one.png", ok: false }]);

  clock += 300_000;
  await scans(remote, 2);
  expect(imported.map((item) => item.contents)).toEqual(["a@1"]);
});

it("leaves a file over the size limit alone for good", async () => {
  const remote = await worker("icloud-album:one", { maxBytes: 2 });
  await scans(remote, 3);

  expect(imported).toEqual([]);
  expect(reports).toEqual([
    { name: "one.png", ok: false },
    { name: "two.png", ok: false },
  ]);

  clock += 3_600_000;
  await scans(await worker("icloud-album:one", { maxBytes: 2 }), 3);
  expect(fetches).toEqual(["a", "b"]);
});

it("stops downloading a file the import keeps refusing, until it changes", async () => {
  album = [{ id: "a", version: "1", name: "empty.png" }];
  let refusing = true;
  const remote = await worker("icloud-album:one", {
    async ingest() {
      return refusing ? { ok: false } : { ok: true, id: "save-1" };
    },
  });
  for (let round = 0; round < 6; round += 1) {
    await scans(remote, 2);
    clock += 3_600_000;
  }

  expect(fetches).toEqual(["a", "a", "a"]);
  expect(reports).toEqual([{ name: "empty.png", ok: false }]);

  refusing = false;
  album = [{ id: "a", version: "2", name: "empty.png" }];
  await scans(remote, 2);
  expect(reports.at(-1)).toEqual({ name: "empty.png", ok: true });
});

it("counts downloads that didn't arrive apart from files the import refused", async () => {
  album = [{ id: "a", version: "1", name: "one.png" }];
  let tries = 0;
  let refusedOnce = false;
  const remote = await worker("icloud-album:one", {
    /** Two tries stall, then the file arrives. */
    fetch(url, init) {
      tries += 1;
      return tries <= 2 ? hanging(url, init) : fetcher(url, init);
    },
    stallMs: 20,
    /** The import refuses it once, then takes it. */
    async ingest() {
      if (refusedOnce) return { ok: true, id: "save-1" };
      refusedOnce = true;
      return { ok: false };
    },
  });
  for (let round = 0; round < 4; round += 1) {
    await scans(remote, 2);
    clock += 3_600_000;
  }

  expect(tries).toBe(4);
  expect(reports).toEqual([
    { name: "one.png", ok: false },
    { name: "one.png", ok: true },
  ]);
});

it("tries the files it gave up on again once they are forgotten", async () => {
  await scans(await worker("icloud-album:one", { maxBytes: 2 }), 3);
  await scans(await worker("google-drive:two", { maxBytes: 2 }), 3);
  expect(imported).toEqual([]);

  await forgetGivenUp(
    join(root, "auto-import-remote.json"),
    "icloud-album:one",
  );
  clock += 3_600_000;
  await scans(await worker("icloud-album:one"), 3);
  await scans(await worker("google-drive:two"), 3);

  expect(imported.map((item) => item.contents)).toEqual(["a@1", "b@1"]);
  expect(imported.every((item) => item.sourceId.startsWith("auto:"))).toBe(
    true,
  );
});

it("stops while a file's address is still being asked for", async () => {
  const remote = await worker("icloud-album:one", {
    client: {
      describe: client.describe,
      async list() {
        return {
          name: "Screenshots",
          items: [
            {
              id: "a",
              version: "1",
              name: "one.png",
              /** A sign-in renewal that never answers. */
              download: () => new Promise(() => {}),
            },
          ],
        };
      },
    },
  });

  await turn(remote);
  await remote.scan();
  await remote.stop();

  expect(imported).toEqual([]);
});
