import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SOURCE_SYNC_PREFS } from "@pond/schema/db";
import type { ExtensionCookie } from "@pond/schema/session";
import Database from "better-sqlite3";
import { app, BrowserWindow, session } from "electron";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getGlobalDb } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";
import { pauseSource, resumeSource } from "./pipeline/rate-governor";
import { invalidatePrefs } from "./prefs";
import { importSessionCookies } from "./session-import";
import {
  createAccount,
  getAccount,
  partitionForAccount,
} from "./sync/accounts";

interface HeldCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
}

/** Keeps cookies the way Electron does: one per name, domain and path, removed by every match for a name and URL. */
class Jar {
  held: Array<HeldCookie> = [];

  async get(): Promise<Array<HeldCookie>> {
    return [...this.held];
  }

  async set(details: Electron.CookiesSetDetails): Promise<void> {
    const next: HeldCookie = {
      name: details.name ?? "",
      value: details.value ?? "",
      domain: details.domain ?? new URL(details.url).hostname,
      path: details.path ?? "/",
    };
    this.held = this.held.filter(
      (c) =>
        c.name !== next.name ||
        c.domain !== next.domain ||
        c.path !== next.path,
    );
    this.held.push(next);
  }

  async remove(url: string, name: string): Promise<void> {
    const { hostname, pathname } = new URL(url);
    this.held = this.held.filter((c) => {
      const reaches = c.domain.startsWith(".")
        ? `.${hostname}`.endsWith(c.domain)
        : hostname === c.domain;
      return c.name !== name || !reaches || !pathname.startsWith(c.path);
    });
  }

  list(): Array<string> {
    return this.held.map((c) => `${c.name}=${c.value} ${c.domain}`).sort();
  }
}

function cookie(
  name: string,
  value: string,
  domain = ".github.com",
): ExtensionCookie {
  return {
    name,
    value,
    domain,
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "unspecified",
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

describe.skipIf(!nativeSqliteAvailable())("reconnecting an Account", () => {
  let directory = "";
  const jars = new Map<string, Jar>();

  function jarFor(partition: string): Jar {
    const jar = jars.get(partition) ?? new Jar();
    jars.set(partition, jar);
    return jar;
  }

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-session-import-"));
    app.setPath("userData", directory);
    invalidatePrefs();
    invalidatePaths();
    resolvePaths(mkdtempSync(join(directory, "library-")));
    Object.assign(session, {
      fromPartition: (name: string) => ({
        cookies: jarFor(name),
        clearStorageData: async () => {},
        setUserAgent: () => {},
        webRequest: {
          onBeforeRequest: () => {},
          onBeforeSendHeaders: () => {},
        },
      }),
    });
  });

  afterAll(async () => {
    closeDb();
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    invalidatePrefs();
    rmSync(directory, { recursive: true, force: true });
  });

  /** GitHub names its account in a cookie, so matching it opens no window, and a pending import starts no fetch. */
  async function connected(...held: Array<ExtensionCookie>) {
    const account = await createAccount({
      source: "github",
      identityKey: "janedoe",
      sync: { ...DEFAULT_SOURCE_SYNC_PREFS, importPending: true },
    });
    const jar = jarFor(partitionForAccount(account.id));
    for (const { name, value, domain, path } of held) {
      const url = `https://${domain.replace(/^\./, "")}/`;
      await jar.set({ url, name, value, domain, path });
    }
    return jar;
  }

  it("drops what an older session left and keeps the browser's cookies", async () => {
    const jar = await connected(
      cookie("user_session", "old"),
      cookie("challenge", "left-over"),
      cookie("_gh_sess", "left-over", ".api.github.com"),
      cookie("user_session", "left-over", "gist.github.com"),
      cookie("SID", "another-site", ".google.com"),
    );
    const result = await importSessionCookies("github", [
      cookie("user_session", "fresh"),
      cookie("dotcom_user", "janedoe"),
    ]);
    expect(result).toMatchObject({ ok: true, imported: 2 });
    expect(jar.list()).toEqual([
      "SID=another-site .google.com",
      "dotcom_user=janedoe .github.com",
      "user_session=fresh .github.com",
    ]);
  });

  it("keeps the held session when the browser is signed out", async () => {
    const jar = await connected(cookie("user_session", "held"));
    const result = await importSessionCookies("github", [
      cookie("_octo", "visitor"),
    ]);
    expect(result).toMatchObject({
      ok: false,
      reason: "no_auth_cookies_in_payload",
    });
    expect(jar.list()).toEqual(["user_session=held .github.com"]);
  });

  it("connects a new Account while its Source is paused", async () => {
    const page = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: () => {},
      setAudioMuted: () => {},
      getURL: () => "https://www.instagram.com/",
      loadURL: async () => page.emit("did-finish-load"),
      executeJavaScript: async () => "janedoe",
    });
    Object.defineProperties(BrowserWindow.prototype, {
      webContents: { configurable: true, value: page },
      on: { configurable: true, value: () => {} },
    });
    await pauseSource("instagram");
    try {
      const result = await importSessionCookies("instagram", [
        cookie("sessionid", "fresh", ".instagram.com"),
        cookie("ds_user_id", "42", ".instagram.com"),
      ]);
      expect(result).toMatchObject({ ok: true, connected: true });
      expect(await getAccount(result.accountId ?? "")).toMatchObject({
        handle: "janedoe",
        identityKey: "42",
      });
    } finally {
      await resumeSource("instagram");
    }
  });
});
