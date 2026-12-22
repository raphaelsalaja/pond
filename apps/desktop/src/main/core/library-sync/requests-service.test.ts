import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createMemoryRemote,
  createMemoryStateStore,
  createNodeFiles,
  createSyncEngine,
  openRemoteLibrary,
  readManifest,
} from "@pond/sync";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { processRequests } from "./requests";
import { createLibrarySyncService } from "./service";

const remote = createMemoryRemote();
const appData = mkdtempSync(join(tmpdir(), "pond-sync-requests-"));
const secrets = new Map<string, string>();
const links: Array<string> = [];

const service = createLibrarySyncService({
  remoteFor: () => remote,
  appData,
  isOnline: () => true,
  deviceName: "Studio",
  secrets: {
    getSecret: async (account) => secrets.get(account) ?? null,
    async setSecret(account, plain) {
      secrets.set(account, plain);
    },
    async deleteSecret(account) {
      secrets.delete(account);
    },
  },
  afterSync: (root) =>
    processRequests(root, {
      async saveLink(url) {
        links.push(url);
      },
      async saveFiles() {},
    }),
});

afterAll(async () => {
  await service.stop();
  rmSync(appData, { recursive: true, force: true });
});

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

describe.skipIf(!nativeSqliteAvailable())("phone requests", () => {
  it("makes a Save from a request another device synced, then removes it everywhere", async () => {
    const studio = join(appData, "Studio.pond");
    mkdirSync(join(studio, "items"), { recursive: true });
    writeFileSync(join(studio, "metadata.json"), '{"id":"lib-a"}\n');
    await service.start(studio, "lib-a");
    const created = await service.create(
      {
        endpoint: "https://account.r2.cloudflarestorage.com",
        region: "auto",
        bucket: "pond",
        accessKeyId: "key",
        secretAccessKey: "secret",
      },
      "correct horse",
    );
    expect(created).toMatchObject({ ok: true });
    /** The app creates its service this way too, so a new Library's password gets the full strength. */
    const full = { cost: 2 ** 17, blockSize: 8, parallelization: 1 };
    expect((await readManifest(remote))?.keys).toMatchObject([
      { kind: "password", kdf: full },
      { kind: "recovery", kdf: full },
    ]);
    await until(() => !!service.status().lastSyncedAt);

    /** The phone, as another device writing to the same bucket. */
    const phoneRoot = mkdtempSync(join(tmpdir(), "pond-phone-"));
    const request = join(phoneRoot, "requests", "r1", "request.json");
    mkdirSync(dirname(request), { recursive: true });
    writeFileSync(
      request,
      JSON.stringify({
        kind: "link",
        url: "https://example.com/post",
        createdAt: "2026-12-14T03:00:00.000Z",
      }),
    );
    const opened = await openRemoteLibrary(remote, "correct horse");
    const phone = createSyncEngine({
      remote,
      files: createNodeFiles(phoneRoot),
      state: createMemoryStateStore(),
      keys: opened.keys,
      deviceName: "iPhone",
    });
    await phone.sync();

    service.syncNow();
    await until(
      () => links.length === 1 && !existsSync(join(studio, "requests", "r1")),
    );
    expect(links).toEqual(["https://example.com/post"]);

    /** The removal syncs back, so the phone stops listing it. The computer sends it on the run after the one that made the Save. */
    const deadline = Date.now() + 15_000;
    while (existsSync(request)) {
      if (Date.now() > deadline)
        throw new Error("the removal never reached the phone");
      await phone.sync();
    }
    rmSync(phoneRoot, { recursive: true, force: true });
  });
});
