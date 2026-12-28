import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { RemoteFolderError } from "./types";
import type { RemoteFetch, RemoteFolderClient, RemoteItem } from "./types";
import { createRemoteImportWorker } from "./worker";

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
        }),
      })),
    };
  },
};

const fetcher: RemoteFetch = async (url) => {
  const [id, version] = url.split("/").slice(-2);
  return refused.has(id ?? "")
    ? new Response("", { status: 410 })
    : new Response(`${id}@${version}`);
};

function worker(key = "icloud-album:one") {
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
  });
}

async function scans(target: { scan(): Promise<void> }, count: number) {
  for (let turn = 0; turn < count; turn += 1) await target.scan();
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
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it("imports what the album holds, one item a turn, then waits to look again", async () => {
  const remote = await worker();

  await remote.scan();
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
  await remote.scan();

  expect(reads).toEqual([{ problem: "not-public" }]);

  listProblem = null;
  clock += 59_000;
  await remote.scan();
  expect(reads).toHaveLength(1);

  clock += 1000;
  await scans(remote, 3);
  expect(reads).toEqual([{ problem: "not-public" }, { name: "Screenshots" }]);
  expect(imported).toHaveLength(2);
});
