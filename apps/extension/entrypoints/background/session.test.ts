import type { NativeRequest } from "@pond/schema/native";
import type { Source } from "@pond/schema/source-ids";
import { afterEach, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { startSessionConnect, startSessionFollow } from "./session";
import type { SessionApi } from "./session";

type CookieListener = Parameters<SessionApi["onCookieChanged"]>[0];

function browserCookie(
  domain: string,
  name: string,
  value = "value",
): chrome.cookies.Cookie {
  return {
    domain,
    name,
    value,
    path: "/",
    hostOnly: false,
    httpOnly: true,
    secure: true,
    sameSite: "unspecified",
    session: false,
    storeId: "0",
  };
}

afterEach(() => {
  vi.useRealTimers();
  fakeBrowser.reset();
});

it("keeps every missed Source when a cookie changes during startup", async () => {
  vi.useFakeTimers();
  let cookieListener: CookieListener | undefined;
  let releaseFirst: (() => void) | undefined;
  const firstRequest = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const requests: Array<Source> = [];
  const api: SessionApi = {
    getCookies: async () => [],
    onCookieChanged: (listener) => {
      cookieListener = listener;
    },
    nativeCall: async (request) => {
      if (request.type !== "session.refresh") {
        throw new Error("Unexpected native request");
      }
      requests.push(request.source);
      if (requests.length === 1) await firstRequest;
      return { ok: false, error: "offline" };
    },
  };

  startSessionFollow(api);
  await vi.advanceTimersByTimeAsync(0);
  expect(requests).toEqual(["twitter"]);
  if (!cookieListener) throw new Error("Cookie listener was not registered");
  cookieListener({
    removed: false,
    cause: "explicit",
    cookie: {
      domain: ".github.com",
      name: "user_session",
      value: "changed",
      path: "/",
      hostOnly: false,
      httpOnly: true,
      secure: true,
      sameSite: "unspecified",
      session: false,
      storeId: "0",
    },
  });
  await vi.advanceTimersByTimeAsync(5000);
  expect(requests).toEqual(["twitter"]);

  releaseFirst?.();
  await vi.advanceTimersByTimeAsync(0);

  expect(await fakeBrowser.storage.session.get("sessionFollow")).toEqual({
    sessionFollow: { missed: ["twitter", "github", "youtube"], untracked: [] },
  });
  expect(requests).toEqual(["twitter", "github", "github", "youtube"]);
});

it("forwards a YouTube rotation that lands on Google's domain", async () => {
  vi.useFakeTimers();
  let cookieListener: CookieListener | undefined;
  const refreshes: Array<Source> = [];
  const api: SessionApi = {
    getCookies: async () => [],
    onCookieChanged: (listener) => {
      cookieListener = listener;
    },
    nativeCall: async (request) => {
      if (request.type !== "session.refresh") {
        throw new Error("Unexpected native request");
      }
      refreshes.push(request.source);
      return { ok: true, data: { tracked: true, refreshed: true } };
    },
  };

  startSessionFollow(api);
  await vi.advanceTimersByTimeAsync(0);
  expect(refreshes).toEqual(["twitter", "github", "youtube"]);
  refreshes.length = 0;
  if (!cookieListener) throw new Error("Cookie listener was not registered");

  cookieListener({
    removed: false,
    cause: "explicit",
    cookie: browserCookie(".google.com", "__Secure-1PSIDTS"),
  });
  await vi.advanceTimersByTimeAsync(5000);

  expect(refreshes).toEqual(["youtube"]);
});

it("refreshes YouTube with cookies from YouTube and Google domains", async () => {
  vi.useFakeTimers();
  const requests: Array<NativeRequest> = [];
  const api: SessionApi = {
    getCookies: async ({ domain }) => {
      if (domain === "youtube.com") {
        return [browserCookie(".youtube.com", "SID", "session-a")];
      }
      if (domain === "google.com") {
        return [browserCookie(".google.com", "__Secure-1PSIDTS", "rotated")];
      }
      return [];
    },
    onCookieChanged: () => {},
    nativeCall: async (request) => {
      if (request.type !== "session.refresh") {
        throw new Error("Unexpected native request");
      }
      requests.push(request);
      return { ok: true, data: { tracked: true, refreshed: true } };
    },
  };

  startSessionFollow(api);
  await vi.advanceTimersByTimeAsync(0);

  const refresh = requests.find(
    (request) =>
      request.type === "session.refresh" && request.source === "youtube",
  );
  if (refresh?.type !== "session.refresh") {
    throw new Error("YouTube refresh was not sent");
  }
  expect(refresh.cookies).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "SID", domain: ".youtube.com" }),
      expect.objectContaining({
        name: "__Secure-1PSIDTS",
        domain: ".google.com",
      }),
    ]),
  );
});

it("caps a multi-domain YouTube refresh at 500 cookies", async () => {
  vi.useFakeTimers();
  const requests: Array<NativeRequest> = [];
  const api: SessionApi = {
    getCookies: async ({ domain }) => {
      if (domain === "youtube.com" || domain === "google.com") {
        return Array.from({ length: 300 }, (_, index) =>
          browserCookie(`.${domain}`, `cookie-${index}`),
        );
      }
      return [];
    },
    onCookieChanged: () => {},
    nativeCall: async (request) => {
      if (request.type !== "session.refresh") {
        throw new Error("Unexpected native request");
      }
      requests.push(request);
      return { ok: true, data: { tracked: true, refreshed: true } };
    },
  };

  startSessionFollow(api);
  await vi.advanceTimersByTimeAsync(0);

  const refresh = requests.find(
    (request) =>
      request.type === "session.refresh" && request.source === "youtube",
  );
  if (refresh?.type !== "session.refresh") {
    throw new Error("YouTube refresh was not sent");
  }
  expect(refresh.cookies).toHaveLength(500);
  expect(
    refresh.cookies.some((cookie) => cookie.domain === ".google.com"),
  ).toBe(true);
});

it("keeps a newly connected Source tracked during a pending refresh", async () => {
  vi.useFakeTimers();
  await fakeBrowser.storage.session.set({
    sessionFollow: { missed: [], untracked: ["github"] },
  });
  let releaseFirst: (() => void) | undefined;
  const firstRequest = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const refreshed: Array<Source> = [];
  const imported = vi.fn();
  const connected = vi.fn();
  const api: SessionApi = {
    getCookies: async () => [],
    onCookieChanged: () => {},
    nativeCall: async (request) => {
      if (request.type === "session.pending") {
        return { ok: true, data: { source: "github" } };
      }
      if (request.type === "session.import") {
        imported();
        return {
          ok: true,
          data: { ok: true, imported: 1, connected: true, accountId: "github" },
        };
      }
      if (request.type !== "session.refresh") {
        throw new Error("Unexpected native request");
      }
      refreshed.push(request.source);
      if (request.source === "twitter") await firstRequest;
      return { ok: true, data: { tracked: true, refreshed: true } };
    },
  };

  startSessionFollow(api);
  await vi.advanceTimersByTimeAsync(0);
  expect(refreshed).toEqual(["twitter"]);
  startSessionConnect(connected, api);
  await vi.advanceTimersByTimeAsync(0);
  expect(imported).toHaveBeenCalledOnce();
  expect(connected).not.toHaveBeenCalled();

  releaseFirst?.();
  await vi.advanceTimersByTimeAsync(0);

  expect(connected).toHaveBeenCalledOnce();
  expect(refreshed).toEqual(["twitter", "github", "youtube"]);
  expect(await fakeBrowser.storage.session.get("sessionFollow")).toEqual({
    sessionFollow: { missed: [], untracked: [] },
  });
});

it("sends the browser's agent with a connecting session", async () => {
  vi.useFakeTimers();
  const browserAgent = {
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
    brands: [
      { brand: "Chromium", version: "142" },
      { brand: "Google Chrome", version: "142" },
    ],
    platform: "macOS",
    mobile: false,
  };
  const imports: Array<NativeRequest> = [];
  const api: SessionApi = {
    getCookies: async () => [],
    onCookieChanged: () => {},
    browserAgent: () => browserAgent,
    nativeCall: async (request) => {
      if (request.type === "session.pending") {
        return { ok: true, data: { source: "linkedin" } };
      }
      if (request.type === "session.import") {
        imports.push(request);
        return {
          ok: true,
          data: { ok: true, imported: 1, connected: true },
        };
      }
      throw new Error("Unexpected native request");
    },
  };

  startSessionConnect(() => {}, api);
  await vi.advanceTimersByTimeAsync(0);

  expect(imports).toEqual([
    {
      type: "session.import",
      source: "linkedin",
      cookies: [],
      browser: browserAgent,
    },
  ]);
});
