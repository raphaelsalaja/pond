import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  cleanupStaleUpdaterCache,
  resolveUpdaterCacheDir,
} from "./updater-cache";

const roots: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "pond-updater-cache-test-"));
  roots.push(root);
  return root;
}

async function writePendingUpdate(
  cacheDir: string,
  fileName = "Pond-2.10.0-arm64.zip",
) {
  const pendingDir = join(cacheDir, "pending");
  await writeFile(join(pendingDir, fileName), "payload", {
    encoding: "utf8",
    flag: "wx",
  });
  await writeFile(
    join(pendingDir, "update-info.json"),
    JSON.stringify({ fileName, sha512: "sha" }),
    { encoding: "utf8", flag: "wx" },
  );
  await writeFile(join(pendingDir, "current.blockmap"), "blockmap", {
    encoding: "utf8",
    flag: "wx",
  });
}

async function cacheFixture(fileName = "Pond-2.10.0-arm64.zip") {
  const root = await fixture();
  const cacheDir = join(root, "@ponddesktop-updater");
  const pendingDir = join(cacheDir, "pending");
  await mkdir(pendingDir, { recursive: true });
  await writePendingUpdate(cacheDir, fileName);
  await writeFile(join(cacheDir, "update.zip"), "differential baseline", {
    encoding: "utf8",
    flag: "wx",
  });
  return { root, cacheDir, pendingDir };
}

describe("resolveUpdaterCacheDir", () => {
  it("resolves the configured cache name in the macOS cache root", async () => {
    const root = await fixture();
    await writeFile(
      join(root, "app-update.yml"),
      "updaterCacheDirName: '@ponddesktop-updater'\n",
    );

    await expect(
      resolveUpdaterCacheDir({
        resourcesPath: root,
        platform: "darwin",
        env: {},
        home: join(root, "home"),
      }),
    ).resolves.toBe(
      join(root, "home", "Library", "Caches", "@ponddesktop-updater"),
    );
  });

  it("uses the platform cache roots electron-updater uses", async () => {
    const root = await fixture();
    await writeFile(
      join(root, "app-update.yml"),
      "updaterCacheDirName: '@ponddesktop-updater'\n",
    );

    await expect(
      resolveUpdaterCacheDir({
        resourcesPath: root,
        platform: "win32",
        env: { LOCALAPPDATA: join(root, "local-app-data") },
        home: join(root, "home"),
      }),
    ).resolves.toBe(join(root, "local-app-data", "@ponddesktop-updater"));
    await expect(
      resolveUpdaterCacheDir({
        resourcesPath: root,
        platform: "linux",
        env: { XDG_CACHE_HOME: join(root, "xdg-cache") },
        home: join(root, "home"),
      }),
    ).resolves.toBe(join(root, "xdg-cache", "@ponddesktop-updater"));
  });

  it("refuses a configured cache name that escapes the cache root", async () => {
    const root = await fixture();
    await writeFile(
      join(root, "app-update.yml"),
      "updaterCacheDirName: '../outside'\n",
    );

    await expect(
      resolveUpdaterCacheDir({ resourcesPath: root, home: root }),
    ).resolves.toBeNull();
  });
});

describe("cleanupStaleUpdaterCache", () => {
  it("removes a staged pending payload and keeps the differential baseline", async () => {
    const { cacheDir, pendingDir } = await cacheFixture();

    const result = await cleanupStaleUpdaterCache({
      cacheDir,
      currentVersion: "2.10.0",
    });

    expect(result).toEqual({
      action: "removed-stale",
      removedBytes: expect.any(Number),
      version: "2.10.0",
    });
    await expect(stat(pendingDir)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(join(cacheDir, "update.zip"), "utf8")).resolves.toBe(
      "differential baseline",
    );
    expect(result.removedBytes).toBeGreaterThan(0);
  });

  it.each(["Pond-2.10.0-x64.exe", "Pond-2.10.0-arm64.AppImage"])(
    "removes an applied %s payload",
    async (fileName) => {
      const { cacheDir, pendingDir } = await cacheFixture(fileName);

      const result = await cleanupStaleUpdaterCache({
        cacheDir,
        currentVersion: "2.10.0",
      });

      expect(result).toMatchObject({
        action: "removed-stale",
        version: "2.10.0",
      });
      await expect(stat(pendingDir)).rejects.toMatchObject({ code: "ENOENT" });
    },
  );

  it("removes an older pending payload that can no longer be installed", async () => {
    const { cacheDir, pendingDir } = await cacheFixture("Pond-2.9.0-arm64.zip");

    const result = await cleanupStaleUpdaterCache({
      cacheDir,
      currentVersion: "2.10.0",
    });

    expect(result.action).toBe("removed-stale");
    expect(result.version).toBe("2.9.0");
    await expect(stat(pendingDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps a newer downloaded update and removes only interrupted downloads", async () => {
    const { cacheDir, pendingDir } = await cacheFixture(
      "Pond-2.11.0-arm64.zip",
    );
    await writeFile(join(pendingDir, "temp-Pond-2.11.0-arm64.zip"), "partial");
    await writeFile(join(pendingDir, "0-temp-Pond-2.11.0-arm64.zip"), "old");

    const result = await cleanupStaleUpdaterCache({
      cacheDir,
      currentVersion: "2.10.0",
    });

    expect(result).toEqual({
      action: "kept-newer",
      removedBytes: 10,
      version: "2.11.0",
    });
    await expect(
      readFile(join(pendingDir, "Pond-2.11.0-arm64.zip"), "utf8"),
    ).resolves.toBe("payload");
    await expect(readdir(pendingDir)).resolves.not.toContain(
      "temp-Pond-2.11.0-arm64.zip",
    );
  });

  it("removes a newer pending cache whose payload is missing", async () => {
    const { cacheDir, pendingDir } = await cacheFixture(
      "Pond-2.11.0-arm64.zip",
    );
    await rm(join(pendingDir, "Pond-2.11.0-arm64.zip"));

    const result = await cleanupStaleUpdaterCache({
      cacheDir,
      currentVersion: "2.10.0",
    });

    expect(result.action).toBe("removed-incomplete");
    await expect(stat(pendingDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("removes a pending cache with unusable update metadata", async () => {
    const { cacheDir, pendingDir } = await cacheFixture();
    await writeFile(join(pendingDir, "update-info.json"), "not json");

    const result = await cleanupStaleUpdaterCache({
      cacheDir,
      currentVersion: "2.10.0",
    });

    expect(result.action).toBe("removed-incomplete");
    await expect(stat(pendingDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps an unrecognised valid pending artifact name", async () => {
    const { cacheDir, pendingDir } = await cacheFixture("latest.zip");

    const result = await cleanupStaleUpdaterCache({
      cacheDir,
      currentVersion: "2.10.0",
    });

    expect(result.action).toBe("kept-unknown");
    await expect(stat(join(pendingDir, "latest.zip"))).resolves.toMatchObject({
      size: 7,
    });
  });

  it("does nothing when no pending update cache exists", async () => {
    const root = await fixture();

    await expect(
      cleanupStaleUpdaterCache({
        cacheDir: join(root, "updater-cache"),
        currentVersion: "2.10.0",
      }),
    ).resolves.toEqual({ action: "missing", removedBytes: 0 });
  });
});
