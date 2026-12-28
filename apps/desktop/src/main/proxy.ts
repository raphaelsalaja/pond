import type { Prefs } from "@pond/schema/db";
import type { ProxyConfig, Session } from "electron";
import log from "electron-log/main.js";

type SystemPrefs = Pick<Prefs["system"], "proxyMode" | "proxyUrl">;
type ProxySession = Pick<Session, "setProxy">;

export function proxyConfig(prefs: SystemPrefs): ProxyConfig {
  if (prefs.proxyMode === "manual" && prefs.proxyUrl) {
    return { mode: "fixed_servers", proxyRules: prefs.proxyUrl };
  }
  return { mode: prefs.proxyMode === "direct" ? "direct" : "system" };
}

/**
 * Every Electron session keeps its own proxy, so the choice goes to the default,
 * account and scraper sessions alike, and to each session created after it.
 */
export function createProxySessions(
  onError: (cause: unknown) => void = () => {},
) {
  const seen = new WeakSet<ProxySession>();
  /** Per-Save partitions come and go, so the list holds them weakly. */
  let sessions: Array<WeakRef<ProxySession>> = [];
  let current: ProxyConfig | null = null;

  function live(): Array<ProxySession> {
    const found: Array<ProxySession> = [];
    sessions = sessions.filter((ref) => {
      const ses = ref.deref();
      if (ses) found.push(ses);
      return ses !== undefined;
    });
    return found;
  }

  return {
    track(ses: ProxySession): void {
      if (seen.has(ses)) return;
      seen.add(ses);
      sessions.push(new WeakRef(ses));
      /** A new session starts on the system proxy. */
      if (current && current.mode !== "system") {
        ses.setProxy(current).catch(onError);
      }
    },
    async apply(config: ProxyConfig): Promise<void> {
      current = config;
      await Promise.all(live().map((ses) => ses.setProxy(config)));
    },
  };
}

export const proxySessions = createProxySessions((cause) =>
  log.warn("[pond] couldn't apply the proxy to a new session", cause),
);

/** Chromium starts on the system proxy, so a saved Direct or Manual choice is applied again at every launch. */
export async function applySavedProxy(deps: {
  getPrefs: () => Promise<Prefs>;
  setProxy: (config: ProxyConfig) => Promise<void>;
}): Promise<void> {
  const { system } = await deps.getPrefs();
  if (system.proxyMode === "system") return;
  await deps.setProxy(proxyConfig(system));
}

/** The saved choice for the default session and, through `proxySessions`, for each session opened after it. */
export function applySavedProxyToSessions(
  getPrefs: () => Promise<Prefs>,
  defaultSession: ProxySession,
  sessions: Pick<typeof proxySessions, "track" | "apply"> = proxySessions,
): Promise<void> {
  return applySavedProxy({
    getPrefs,
    setProxy: (config) => {
      sessions.track(defaultSession);
      return sessions.apply(config);
    },
  });
}
