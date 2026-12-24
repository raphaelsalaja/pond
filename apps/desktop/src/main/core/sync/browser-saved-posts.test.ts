import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isJsonValue } from "@pond/schema/json";
import type { JsonValue } from "@pond/schema/json";
import Database from "better-sqlite3";
import { app } from "electron";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { closeDb, getDb, getGlobalDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { stopSourceForSignIn } from "../pipeline/source-admission";
import { claimDueTasks } from "../pipeline/task-queue";
import { invalidatePrefs, setPrefs } from "../prefs";
import { clusterReply, savedPost } from "../refresh/harvest/linkedin/fixture";
import { createAccount, getAccountSync } from "./accounts";
import { importSavedPostsPage } from "./browser-saved-posts";

const FIRST = "7212345678901234561";
const SECOND = "7212345678901234562";

function reply(ids: Array<string>, start: number, total: number): JsonValue {
  const body = clusterReply(ids.map(savedPost), { start, count: 1, total });
  if (!isJsonValue(body)) throw new Error("The fixture isn't JSON");
  return body;
}

function page(ids: Array<string>, start: number, total: number) {
  return {
    source: "linkedin" as const,
    viewer: { included: [{ publicIdentifier: "janedoe" }] },
    start,
    reply: reply(ids, start, total),
  };
}

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

describe.skipIf(!nativeSqliteAvailable())("saved posts from a browser", () => {
  let directory = "";

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-browser-saved-posts-"));
    app.setPath("userData", directory);
    app.setPath("downloads", directory);
    invalidatePrefs();
  });

  beforeEach(async () => {
    invalidatePaths();
    resolvePaths(mkdtempSync(join(directory, "library-")));
    await setPrefs({ sync: { accounts: {} } });
  });

  afterEach(() => closeDb());

  afterAll(async () => {
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    invalidatePrefs();
    rmSync(directory, { recursive: true, force: true });
  });

  it("queues each page once, without LinkedIn's session, and marks the list read at its end", async () => {
    const account = await createAccount({
      source: "linkedin",
      handle: "janedoe",
    });

    /** A sign-in stop holds every task that would ask LinkedIn for something. */
    await stopSourceForSignIn("linkedin");

    expect(await importSavedPostsPage(page([FIRST], 0, 2))).toEqual({
      ok: true,
      count: 1,
      added: 1,
      next: 1,
      known: false,
    });
    expect((await getAccountSync(account.id)).lastFullSyncAt).toBeNull();

    expect(await importSavedPostsPage(page([SECOND], 1, 2))).toMatchObject({
      added: 1,
      next: null,
    });
    expect((await getAccountSync(account.id)).lastFullSyncAt).not.toBeNull();

    expect(await importSavedPostsPage(page([FIRST], 0, 2))).toMatchObject({
      added: 0,
      next: 1,
      known: true,
    });
    const { $raw } = await getDb();
    expect(
      $raw
        .prepare("SELECT source_id, account_id, title FROM saves ORDER BY 1")
        .all(),
    ).toEqual(
      [FIRST, SECOND].map((id) => ({
        source_id: id,
        account_id: account.id,
        title: "Shipping our new design system today.",
      })),
    );
    const claimed = await claimDueTasks({
      owner: "test",
      limit: 10,
      availableInteractive: 0,
      availableBackground: 10,
      availableByOp: { harvest_metadata: 10 },
    });
    expect(claimed.map((task) => task.local)).toEqual([true, true]);
  });

  it("won't add another person's posts to a connected Account", async () => {
    expect(await importSavedPostsPage(page([FIRST], 0, 1))).toEqual({
      ok: false,
      reason: "not_connected",
    });
    await createAccount({ source: "linkedin", handle: "someoneelse" });
    expect(await importSavedPostsPage(page([FIRST], 0, 1))).toEqual({
      ok: false,
      reason: "other_account",
    });
  });

  it("doesn't call a reply it can't read the whole list", async () => {
    const account = await createAccount({
      source: "linkedin",
      handle: "janedoe",
    });
    expect(
      await importSavedPostsPage({ ...page([], 0, 0), reply: { data: null } }),
    ).toMatchObject({ ok: true, count: 0, next: null });
    expect((await getAccountSync(account.id)).lastFullSyncAt).toBeNull();
  });
});
