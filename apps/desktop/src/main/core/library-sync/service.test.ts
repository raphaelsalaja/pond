import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createMemoryRemote, readPairingLink } from "@pond/sync";
import Database from "better-sqlite3";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { LibrarySyncStatus } from "../../../shared/library-sync-contracts";
import { createLibrarySyncService } from "./service";

const remote = createMemoryRemote();
const appData = mkdtempSync(join(tmpdir(), "pond-sync-app-"));
const secrets = new Map<string, string>();

/** `requests-service.test.ts` covers the real settings, which take about half a second a key on a runner. */
const FAST_KDF = { cost: 1024, blockSize: 8, parallelization: 1 };

const service = createLibrarySyncService(
  {
    remoteFor: () => remote,
    appData,
    isOnline: () => true,
    deviceName: "Test",
    secrets: {
      getSecret: async (account) => secrets.get(account) ?? null,
      async setSecret(account, plain) {
        secrets.set(account, plain);
      },
      async deleteSecret(account) {
        secrets.delete(account);
      },
    },
  },
  FAST_KDF,
);

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const folders: Array<string> = [appData];

afterEach(async () => {
  await service.stop();
});

afterAll(() => {
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

function library(name: string): string {
  const root = join(
    mkdtempSync(join(tmpdir(), `pond-sync-${name}-`)),
    `${name}.pond`,
  );
  folders.push(dirname(root));
  mkdirSync(root);
  return root;
}

function put(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

async function until(
  check: (status: LibrarySyncStatus) => boolean,
): Promise<LibrarySyncStatus> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const status = service.status();
    if (check(status)) return status;
    if (Date.now() > deadline) {
      throw new Error(`timed out at ${JSON.stringify(status)}`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

const bucket = {
  endpoint: "https://account.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "pond",
  accessKeyId: "key",
  secretAccessKey: "secret",
};

describe.skipIf(!nativeSqliteAvailable())("Library sync service", () => {
  it("turns on sync, then downloads the Library into a new folder on another device", async () => {
    const studio = library("Studio");
    put(studio, "metadata.json", '{"id":"lib-a"}\n');
    put(studio, "items/one.info/info.json", '{"schema":4}\n');
    put(studio, "items/one.info/image.png", "png");
    put(studio, "_video_cache/one.mp4", "cache");

    await service.start(studio, "lib-a");
    expect(service.status().state).toBe("off");
    expect(await service.checkBucket(bucket)).toEqual({
      ok: true,
      contents: "empty",
    });

    const created = await service.create(bucket, "correct horse");
    expect(created).toMatchObject({ ok: true });
    await until((status) => status.state === "idle" && !!status.lastSyncedAt);
    expect(await service.checkBucket(bucket)).toEqual({
      ok: true,
      contents: "this_library",
    });
    expect(await service.create(bucket, "again")).toEqual({
      ok: false,
      reason: "not_empty",
    });

    const other = library("Other");
    await service.start(other, "lib-b");
    expect(await service.checkBucket(bucket)).toEqual({
      ok: true,
      contents: "other_library",
    });
    expect(await service.unlockOther(bucket, "wrong", "password")).toEqual({
      ok: false,
      reason: "wrong_secret",
    });
    if (!created.ok) throw new Error("not created");
    const unlocked = await service.unlockOther(
      bucket,
      created.recoveryCode,
      "recovery",
    );
    if (!unlocked.ok) throw new Error(unlocked.reason);
    expect(unlocked.libraryId).toBe("lib-a");

    const laptop = join(dirname(other), "Laptop.pond");
    expect(await service.join({ bucket, path: laptop, ...unlocked })).toEqual({
      ok: true,
      path: laptop,
    });
    await until((status) => status.join?.state === "ready");
    expect(readFileSync(join(laptop, "metadata.json"), "utf8")).toContain(
      "lib-a",
    );
    expect(readFileSync(join(laptop, "items/one.info/image.png"), "utf8")).toBe(
      "png",
    );
    expect(() => readFileSync(join(laptop, "_video_cache/one.mp4"))).toThrow();
    service.dismissJoin();
    expect(service.status().join).toBeNull();

    await service.start(laptop, "lib-a");
    await until((status) => status.state === "idle");

    /** This computer now syncs the Library from its new folder, so the first folder is a copy. */
    await service.start(studio, "lib-a");
    expect(service.status()).toMatchObject({
      state: "blocked",
      blockedBy: "copy",
    });
  });

  it("pauses, resumes and disconnects", async () => {
    const root = library("Solo");
    put(root, "metadata.json", '{"id":"lib-solo"}\n');
    await service.start(root, "lib-solo");
    expect(await service.pairing()).toBeNull();
    const fresh = { ...bucket, bucket: "solo" };
    remote.objects.clear();
    expect(await service.create(fresh, "password")).toMatchObject({
      ok: true,
    });
    await until((status) => status.state === "idle");

    await service.setPaused(true);
    expect(service.status().state).toBe("paused");
    await service.setPaused(false);
    await until((status) => status.state === "idle");

    const pairing = readPairingLink((await service.pairing()) ?? "");
    expect(pairing).toMatchObject({
      bucket: "solo",
      accessKeyId: fresh.accessKeyId,
      libraryId: "lib-solo",
    });
    expect(Buffer.from(pairing?.libraryKey ?? "", "base64")).toHaveLength(32);

    await service.disconnect();
    expect(service.status().state).toBe("off");
    expect(await service.pairing()).toBeNull();
    expect(secrets.has("library-sync:lib-solo")).toBe(false);
    expect(await service.checkBucket(fresh)).toEqual({
      ok: true,
      contents: "this_library",
    });
  });
});
