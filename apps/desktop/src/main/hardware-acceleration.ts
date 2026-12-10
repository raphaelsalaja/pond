import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Prefs } from "@pond/schema/db";
import log from "electron-log/main.js";

/** Chromium picks its GPU mode before Pond can open its database, so the saved choice is mirrored to a file read at launch. */
const MARKER = "hardware-acceleration-off";

function markerPath(userData: string): string {
  return join(userData, MARKER);
}

export function hardwareAccelerationOff(userData: string): boolean {
  return existsSync(markerPath(userData));
}

export function recordHardwareAcceleration(
  userData: string,
  enabled: boolean,
): void {
  const path = markerPath(userData);
  if (enabled) rmSync(path, { force: true });
  else if (!existsSync(path)) writeFileSync(path, "");
}

interface SyncDeps {
  userData: string;
  getPrefs: () => Promise<Prefs>;
  subscribePrefs: (listener: (prefs: Prefs) => void) => () => void;
}

/** Keeps the launch marker in step with the Hardware Acceleration setting, so the next launch honors it. */
export function syncHardwareAcceleration(deps: SyncDeps): () => void {
  const record = (prefs: Prefs) => {
    try {
      recordHardwareAcceleration(
        deps.userData,
        prefs.system.hardwareAcceleration,
      );
    } catch (cause) {
      log.warn("[pond] couldn't record hardware acceleration", cause);
    }
  };
  const unsubscribe = deps.subscribePrefs(record);
  void deps
    .getPrefs()
    .then(record)
    .catch((cause: unknown) => {
      log.warn("[pond] couldn't read hardware acceleration", cause);
    });
  return unsubscribe;
}
