import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { readSave } from "../pipeline/workers/apply";
import {
  fetchSourceIcon,
  hasSourceIcon,
} from "../pipeline/workers/source-icon";
import { backfillSourceIcons } from "./source-icon-backfill";

const DAY_MS = 24 * 60 * 60_000;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const SITE_ICON = "https://site.example/icon.png";
const SERVICE_ICON =
  "https://www.google.com/s2/favicons?domain=site.example&sz=64";

const missing = () => new Response("missing", { status: 404 });
const PNG_TYPE = { "content-type": "image/png" };
const icon = () => new Response(PNG, { headers: PNG_TYPE });
const page = () =>
  new Response("<html></html>", { headers: { "content-type": "text/html" } });

const timeout = (): Response => {
  throw new DOMException("timed out", "TimeoutError");
};
const offline = (): Response => {
  throw new TypeError("fetch failed");
};

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron || process.env.POND_REQUIRE_NATIVE === "1") {
      throw error;
    }
    return false;
  }
}

async function addSave(id: string, faviconUrl = SITE_ICON): Promise<void> {
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "web",
      sourceId: id,
      url: `https://site.example/${id}`,
      status: "complete",
      rawJson: storedAsRawJson({ capture: { extras: { faviconUrl } } }),
    })
    .run();
}

describe.skipIf(!nativeSqliteAvailable())("source icon backfill", () => {
  let directory = "";
  let requested: Array<string> = [];
  let answer: (url: string) => Response = missing;

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-source-icons-"));
    app.setPath("userData", directory);
    await openLibrary("Files.pond");
    requested = [];
    answer = missing;
  });

  afterEach(() => {
    vi.useRealTimers();
    closeDb();
    invalidatePaths();
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      if (process.platform !== "win32") throw error;
    }
  });

  async function openLibrary(name: string): Promise<void> {
    closeDb();
    invalidatePaths();
    resolvePaths(join(directory, name));
    await getDb();
  }

  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    requested.push(url);
    return answer(url);
  };

  /** The URLs one launch asks for. */
  async function launch(): Promise<Array<string>> {
    requested = [];
    await backfillSourceIcons(fetcher);
    return requested;
  }

  it("asks for an icon that does not exist on the first launch only", async () => {
    await addSave("save-1");

    expect(await launch()).toEqual([SITE_ICON, SERVICE_ICON]);
    expect(await launch()).toEqual([]);
  });

  it.each([
    ["is gone", () => new Response("gone", { status: 410 })],
    ["is a web page", page],
    ["is broken", () => new Response("x", { headers: PNG_TYPE })],
    [
      "is too big",
      () =>
        new Response(PNG, {
          headers: { ...PNG_TYPE, "content-length": "3000000" },
        }),
    ],
  ])("remembers an icon that %s", async (_, response) => {
    await addSave("save-1");
    answer = response;

    expect(await launch()).toEqual([SITE_ICON, SERVICE_ICON]);
    expect(await launch()).toEqual([]);
  });

  it.each([
    ["a timeout", timeout],
    ["an offline Mac", offline],
    ["a rate limit", () => new Response("", { status: 429 })],
    ["a refusal", () => new Response("", { status: 403 })],
    ["a server error", () => new Response("", { status: 503 })],
  ])("asks again on the next launch after %s", async (_, response) => {
    await addSave("save-1");
    answer = response;
    await launch();

    expect(await launch()).toEqual([SITE_ICON, SERVICE_ICON]);
    answer = icon;
    expect(await launch()).toEqual([SITE_ICON]);
    expect(hasSourceIcon((await readSave("save-1"))?.files ?? [])).toBe(true);
  });

  it("asks again only for the URL that failed for now", async () => {
    await addSave("save-1");
    answer = (url) => (url === SITE_ICON ? missing() : offline());
    await launch();

    expect(await launch()).toEqual([SERVICE_ICON]);
  });

  it("does not trust an answer that public Wi-Fi can give for a site", async () => {
    const plain = "http://site.example/icon.png";
    await addSave("save-1", plain);
    answer = page;
    await launch();

    expect(await launch()).toEqual([plain]);
  });

  it("asks once more after 30 days", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01") });
    await addSave("save-1");
    await launch();

    vi.setSystemTime(Date.now() + 29 * DAY_MS);
    expect(await launch()).toEqual([]);
    vi.setSystemTime(Date.now() + DAY_MS);
    expect(await launch()).toEqual([SITE_ICON, SERVICE_ICON]);
    expect(await launch()).toEqual([]);
  });

  it("asks again when the clock moves back before the miss", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-01") });
    await addSave("save-1");
    await launch();

    vi.setSystemTime(new Date("2026-01-01"));
    expect(await launch()).toEqual([SITE_ICON, SERVICE_ICON]);
  });

  it("asks again when you refresh the Save yourself", async () => {
    await addSave("save-1");
    await launch();
    const save = await readSave("save-1");
    if (!save) throw new Error("no Save");

    requested = [];
    await fetchSourceIcon("save-1", save, { fetcher });
    expect(requested).toEqual([SITE_ICON, SERVICE_ICON]);
  });

  it("keeps each Library's misses apart", async () => {
    await addSave("save-1");
    await launch();

    await openLibrary("Other.pond");
    await addSave("save-1");
    expect(await launch()).toEqual([SITE_ICON, SERVICE_ICON]);
    await openLibrary("Files.pond");
    expect(await launch()).toEqual([]);
  });

  it("does not record the icon check as done in a Library opened while it ran", async () => {
    await addSave("save-1");
    const first = resolvePaths();

    /** The user opens another Library while the first icon is fetched. */
    await backfillSourceIcons(async () => {
      await openLibrary("Other.pond");
      return missing();
    });

    const other = resolvePaths();
    expect(other.libraryId).not.toBe(first.libraryId);
    for (const { indexesDir, libraryId } of [first, other]) {
      expect(
        existsSync(join(indexesDir, `${libraryId}.source-icon-check`)),
      ).toBe(false);
    }
  });

  it.each(["{", "[]", '{"https://site.example/icon.png":"yesterday"}', ""])(
    "starts over when the stored misses read %j",
    async (stored) => {
      await addSave("save-1");
      await launch();
      const { indexesDir, libraryId } = resolvePaths();
      const file = join(indexesDir, `${libraryId}.source-icon-misses.json`);
      expect(existsSync(file)).toBe(true);
      writeFileSync(file, stored);

      expect(await launch()).toEqual([SITE_ICON, SERVICE_ICON]);
      expect(await launch()).toEqual([]);
    },
  );
});
