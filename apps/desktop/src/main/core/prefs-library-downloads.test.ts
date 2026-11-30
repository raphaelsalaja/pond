import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { getGlobalDb } from "../db";
import { writeBundleJson } from "../lib/library-config";
import { writeLibraryPointer } from "../lib/library-pointer";
import { invalidatePaths } from "../paths";
import {
  getImageDownloadPrefs,
  getPrefs,
  getVideoDownloadPrefs,
  invalidatePrefs,
  setImageDownloadPrefs,
  setPrefs,
  setVideoDownloadPrefs,
} from "./prefs";

function nativeSqliteAvailable(): boolean {
  try {
    const probe = new Database(":memory:");
    probe.close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const SettingsFileSchema = z.object({
  data: z.looseObject({
    sync: z.looseObject({ launch: z.boolean() }).optional(),
    downloads: z
      .object({
        video: z.looseObject({
          autoDownload: z.boolean(),
          maxHeight: z.number().nullable(),
          sources: z.record(z.string(), z.looseObject({})).optional(),
        }),
        image: z.looseObject({ format: z.string() }),
      })
      .optional(),
  }),
});

/** Stands in for another computer: its own `global.db` never saw these settings. */
async function forgetDeviceSettings(): Promise<void> {
  (await getGlobalDb()).$raw.exec("DELETE FROM settings");
  invalidatePrefs();
}

function closeLibrary(): void {
  rmSync(join(app.getPath("userData"), "library-location.json"), {
    force: true,
  });
  invalidatePaths();
  invalidatePrefs();
}

describe.skipIf(!nativeSqliteAvailable())("Library download settings", () => {
  let dir = "";
  let library = "";

  const settingsFile = () => join(library, "settings.json");
  const readSettingsFile = () =>
    SettingsFileSchema.parse(JSON.parse(readFileSync(settingsFile(), "utf8")))
      .data;

  const newLibrary = () => {
    library = join(dir, `Library ${Math.random().toString(36).slice(2)}.pond`);
    mkdirSync(library, { recursive: true });
  };

  const openLibrary = () => {
    writeLibraryPointer(library);
    invalidatePaths();
    invalidatePrefs();
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pond-library-downloads-"));
    app.setPath("userData", join(dir, "app"));
    app.setPath("home", dir);
    app.setPath("downloads", dir);
    invalidatePaths();
  });

  afterEach(async () => {
    closeLibrary();
    rmSync(library, { recursive: true, force: true });
    await forgetDeviceSettings();
  });

  afterAll(async () => {
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    rmSync(dir, { recursive: true, force: true });
  });

  it("moves this computer's settings into a Library that has none", async () => {
    await setVideoDownloadPrefs({ autoDownload: true, maxHeight: 720 });
    await setVideoDownloadPrefs({ maxHeight: 480 }, "youtube");
    newLibrary();
    writeBundleJson(settingsFile(), { sync: { launch: true } });

    openLibrary();
    const video = await getVideoDownloadPrefs();

    expect(video.autoDownload).toBe(true);
    expect(video.maxHeight).toBe(720);
    expect((await getVideoDownloadPrefs("youtube")).maxHeight).toBe(480);
    const stored = readSettingsFile();
    expect(stored.sync?.launch).toBe(true);
    expect(stored.downloads?.video.autoDownload).toBe(true);
    expect(stored.downloads?.video.maxHeight).toBe(720);
    expect(stored.downloads?.video.sources?.youtube).toEqual({
      maxHeight: 480,
    });
  });

  it("keeps the download settings a Library already has", async () => {
    await setVideoDownloadPrefs({ autoDownload: false, maxHeight: 1080 });
    newLibrary();
    writeBundleJson(settingsFile(), {
      sync: { launch: true },
      downloads: {
        video: { autoDownload: true, maxHeight: 720 },
        image: { format: "webp" },
      },
    });

    openLibrary();
    const video = await getVideoDownloadPrefs();

    expect(video.autoDownload).toBe(true);
    expect(video.maxHeight).toBe(720);
    expect((await getImageDownloadPrefs()).format).toBe("webp");
    expect(readSettingsFile().downloads?.video.maxHeight).toBe(720);
  });

  it("gives every computer that opens the Library the same settings", async () => {
    newLibrary();
    openLibrary();
    await setVideoDownloadPrefs({ autoDownload: true, maxHeight: 1440 });
    await setImageDownloadPrefs({ format: "avif" });

    await forgetDeviceSettings();
    const video = await getVideoDownloadPrefs();

    expect(video.autoDownload).toBe(true);
    expect(video.maxHeight).toBe(1440);
    expect((await getImageDownloadPrefs()).format).toBe("avif");
  });

  it("seeds the next Library with the settings this computer last used", async () => {
    newLibrary();
    openLibrary();
    await setVideoDownloadPrefs({ autoDownload: true });
    const first = library;
    closeLibrary();
    rmSync(first, { recursive: true, force: true });

    newLibrary();
    openLibrary();

    expect((await getVideoDownloadPrefs()).autoDownload).toBe(true);
  });

  it("keeps download settings when preferences change, and the reverse", async () => {
    newLibrary();
    openLibrary();
    await setVideoDownloadPrefs({ maxHeight: 720 });
    await setPrefs({ sync: { launch: true } });

    expect(readSettingsFile().downloads?.video.maxHeight).toBe(720);

    await setVideoDownloadPrefs({ maxHeight: 480 });
    invalidatePrefs();

    expect((await getPrefs()).sync.launch).toBe(true);
    expect(readSettingsFile().sync?.launch).toBe(true);
    expect((await getVideoDownloadPrefs()).maxHeight).toBe(480);
  });

  it("seeds Library preferences into a settings.json that only holds downloads", async () => {
    await setPrefs({ sync: { launch: true } });
    newLibrary();
    writeBundleJson(settingsFile(), {
      downloads: {
        video: { autoDownload: true, maxHeight: 720 },
        image: { format: "png" },
      },
    });

    openLibrary();

    expect((await getPrefs()).sync.launch).toBe(true);
    expect((await getVideoDownloadPrefs()).maxHeight).toBe(720);
    expect(readSettingsFile().downloads?.image.format).toBe("png");
  });

  it("applies a change on top of one another computer made since loading", async () => {
    newLibrary();
    openLibrary();
    await setVideoDownloadPrefs({ autoDownload: false, maxHeight: 1080 });

    const stored = readSettingsFile();
    writeBundleJson(settingsFile(), {
      ...stored,
      downloads: {
        video: { ...stored.downloads?.video, maxHeight: 360 },
        image: stored.downloads?.image,
      },
    });
    await setVideoDownloadPrefs({ autoDownload: true });
    const video = await getVideoDownloadPrefs();

    expect(video.autoDownload).toBe(true);
    expect(video.maxHeight).toBe(360);
  });
});
