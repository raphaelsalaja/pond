import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryRemote, createMemoryStateStore } from "@pond/sync";
import { afterAll, expect, it } from "vitest";
import type { LibrarySyncTarget } from "../../../shared/library-sync-contracts";
import { createLibrarySyncService } from "./service";

/** `requests-service.test.ts` covers the real settings, which take about half a second a key on a runner. */
const FAST_KDF = { cost: 1024, blockSize: 8, parallelization: 1 };

const folders: Array<string> = [];

afterAll(() => {
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

function folder(): string {
  const path = mkdtempSync(join(tmpdir(), "pond-sync-changes-"));
  folders.push(path);
  writeFileSync(join(path, "metadata.json"), "{}\n");
  return path;
}

function bucket(name: string): LibrarySyncTarget {
  return {
    endpoint: "https://account.r2.cloudflarestorage.com",
    region: "auto",
    bucket: name,
    accessKeyId: "key",
    secretAccessKey: "secret",
  };
}

/** A service with one Library syncing, whose bucket `hold` stops from answering until `release`. */
async function syncing() {
  const secrets = new Map<string, string>();
  const remotes = new Map<string, ReturnType<typeof createMemoryRemote>>();
  let held: PromiseWithResolvers<void> | null = null;
  let reached: PromiseWithResolvers<void> | null = null;
  const service = createLibrarySyncService(
    {
      remoteFor(target) {
        const name = target.kind === "pond" ? target.library : target.bucket;
        const remote = remotes.get(name) ?? createMemoryRemote();
        remotes.set(name, remote);
        return {
          ...remote,
          async listFolders(prefix) {
            if (name === "studio" && held) {
              reached?.resolve();
              await held.promise;
            }
            return remote.listFolders(prefix);
          },
        };
      },
      appData: folder(),
      isOnline: () => true,
      deviceName: "Test",
      openState: () => ({ ...createMemoryStateStore(), close() {} }),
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
  const settled = () =>
    expect
      .poll(() => service.status(), { timeout: 5000 })
      .toMatchObject({ state: "idle", lastSyncedAt: expect.any(Number) });
  const studio = folder();
  await service.start(studio, "studio");
  expect(await service.create(bucket("studio"), "password")).toMatchObject({
    ok: true,
  });
  await settled();
  return {
    service,
    studio,
    secrets,
    settled,
    /** Starts a sync and returns once it waits on the bucket. */
    async holdSync() {
      held = Promise.withResolvers<void>();
      reached = Promise.withResolvers<void>();
      service.syncNow();
      await reached.promise;
    },
    /** Waits until a change has stopped the sync, which is still waiting on the bucket. */
    stopping: () =>
      expect.poll(() => service.status().state, { timeout: 5000 }).toBe("off"),
    release() {
      held?.resolve();
      held = null;
    },
  };
}

it("turns off sync when asked while a pause waits for a sync to finish", async () => {
  const { service, secrets, holdSync, stopping, release } = await syncing();
  await holdSync();
  const pausing = service.setPaused(true);
  await stopping();
  const turningOff = service.disconnect();
  release();
  await Promise.all([pausing, turningOff]);
  expect(service.status().state).toBe("off");
  expect(secrets.size).toBe(0);
  await service.stop();
});

it("resumes sync when asked while a pause waits for a sync to finish", async () => {
  const { service, holdSync, stopping, release, settled } = await syncing();
  await holdSync();
  const pausing = service.setPaused(true);
  await stopping();
  const resuming = service.setPaused(false);
  release();
  await Promise.all([pausing, resuming]);
  await settled();
  await service.stop();
});

it("keeps the new Library open when a restart of the last one ends after the switch", async () => {
  const { service, holdSync, stopping, release, settled } = await syncing();
  await holdSync();
  const pausing = service.setPaused(true);
  await stopping();
  const closing = service.stop();
  const home = folder();
  await service.start(home, "home");
  /** The new Library doesn't wait for the last one's sync. */
  expect(await service.create(bucket("home"), "password")).toMatchObject({
    ok: true,
  });
  await settled();
  release();
  await Promise.all([pausing, closing]);
  expect(service.openLibraryId()).toBe("home");
  expect(service.status()).toMatchObject({ state: "idle", bucket: "home" });
  await service.stop();
});

it("applies a pause to the Library it was clicked for when Libraries switch", async () => {
  const { service, studio, holdSync, stopping, release } = await syncing();
  await holdSync();
  const resuming = service.setPaused(false);
  await stopping();
  const pausing = service.setPaused(true);
  const closing = service.stop();
  await service.start(folder(), "home");
  release();
  await Promise.all([resuming, pausing, closing]);
  expect(service.status().state).toBe("off");
  await service.start(studio, "studio");
  expect(service.status().state).toBe("paused");
  await service.stop();
});
