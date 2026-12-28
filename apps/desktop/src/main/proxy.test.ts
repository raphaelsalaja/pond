import { DEFAULT_PREFS } from "@pond/schema/db";
import type { Prefs } from "@pond/schema/db";
import type { ProxyConfig } from "electron";
import { expect, it } from "vitest";
import {
  applySavedProxy,
  applySavedProxyToSessions,
  createProxySessions,
  proxyConfig,
} from "./proxy";

function withProxy(system: Partial<Prefs["system"]>): Prefs {
  return { ...DEFAULT_PREFS, system: { ...DEFAULT_PREFS.system, ...system } };
}

it("maps each proxy setting to Chromium's proxy config", () => {
  expect(proxyConfig({ proxyMode: "system", proxyUrl: "" })).toEqual({
    mode: "system",
  });
  expect(proxyConfig({ proxyMode: "direct", proxyUrl: "" })).toEqual({
    mode: "direct",
  });
  expect(
    proxyConfig({ proxyMode: "manual", proxyUrl: "http://proxy:8080" }),
  ).toEqual({ mode: "fixed_servers", proxyRules: "http://proxy:8080" });
  expect(proxyConfig({ proxyMode: "manual", proxyUrl: "" })).toEqual({
    mode: "system",
  });
});

it("applies a saved manual or direct proxy at launch", async () => {
  const applied: Array<ProxyConfig> = [];
  const setProxy = async (config: ProxyConfig) => {
    applied.push(config);
  };
  await applySavedProxy({
    getPrefs: async () =>
      withProxy({ proxyMode: "manual", proxyUrl: "http://proxy:8080" }),
    setProxy,
  });
  await applySavedProxy({
    getPrefs: async () => withProxy({ proxyMode: "direct" }),
    setProxy,
  });
  await applySavedProxy({
    getPrefs: async () => withProxy({ proxyMode: "system" }),
    setProxy,
  });
  expect(applied).toEqual([
    { mode: "fixed_servers", proxyRules: "http://proxy:8080" },
    { mode: "direct" },
  ]);
});

function fakeSession() {
  const applied: Array<ProxyConfig> = [];
  return {
    applied,
    setProxy: async (config: ProxyConfig) => {
      applied.push(config);
    },
  };
}

it("applies the proxy to every session, including ones opened later", async () => {
  const sessions = createProxySessions();
  const fallback = fakeSession();
  const accounts = fakeSession();
  sessions.track(fallback);
  sessions.track(accounts);
  sessions.track(accounts);
  const manual: ProxyConfig = {
    mode: "fixed_servers",
    proxyRules: "http://proxy:8080",
  };
  await sessions.apply(manual);
  const scrapers = fakeSession();
  sessions.track(scrapers);
  await sessions.apply({ mode: "direct" });
  expect(fallback.applied).toEqual([manual, { mode: "direct" }]);
  expect(accounts.applied).toEqual([manual, { mode: "direct" }]);
  expect(scrapers.applied).toEqual([manual, { mode: "direct" }]);
});

it("leaves a new session on the system proxy until another is chosen", () => {
  const sessions = createProxySessions();
  const later = fakeSession();
  sessions.track(later);
  expect(later.applied).toEqual([]);
});

it("gives the saved proxy to the default session and to sessions opened after it", async () => {
  const applied: Array<[string, ProxyConfig]> = [];
  const sessionNamed = (name: string) => ({
    setProxy: async (config: ProxyConfig) => {
      applied.push([name, config]);
    },
  });
  const sessions = createProxySessions();
  const manual: ProxyConfig = {
    mode: "fixed_servers",
    proxyRules: "http://proxy:8080",
  };

  await applySavedProxyToSessions(
    async () =>
      withProxy({ proxyMode: "manual", proxyUrl: "http://proxy:8080" }),
    sessionNamed("default"),
    sessions,
  );
  sessions.track(sessionNamed("account"));

  expect(applied).toEqual([
    ["default", manual],
    ["account", manual],
  ]);
});
