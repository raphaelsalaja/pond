import { DEFAULT_PREFS } from "@pond/schema/db";
import type { Prefs } from "@pond/schema/db";
import type { ProxyConfig } from "electron";
import { expect, it } from "vitest";
import { applySavedProxy, proxyConfig } from "./proxy";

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
