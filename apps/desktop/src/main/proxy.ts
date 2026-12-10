import type { Prefs } from "@pond/schema/db";
import type { ProxyConfig } from "electron";

type SystemPrefs = Pick<Prefs["system"], "proxyMode" | "proxyUrl">;

export function proxyConfig(prefs: SystemPrefs): ProxyConfig {
  if (prefs.proxyMode === "manual" && prefs.proxyUrl) {
    return { mode: "fixed_servers", proxyRules: prefs.proxyUrl };
  }
  return { mode: prefs.proxyMode === "direct" ? "direct" : "system" };
}

/** Chromium starts on the system proxy, so a saved Direct or Manual choice is applied again at every launch. */
export async function applySavedProxy(deps: {
  getPrefs: () => Promise<Prefs>;
  setProxy: (config: ProxyConfig) => Promise<void>;
}): Promise<void> {
  const { system } = await deps.getPrefs();
  if (system.proxyMode === "system") return;
  await deps.setProxy(proxyConfig(system));
}
