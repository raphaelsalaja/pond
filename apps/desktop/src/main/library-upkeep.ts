/**
 * The upkeep Pond does by itself for the open Library and its caches. None of
 * it needs a window, so the app and the server both start it here.
 */
import log from "electron-log/main.js";
import { restoreInterruptedScreenshotThemes } from "./core/refresh/harvest-window";
import {
  registerCacheMaintenanceCron,
  registerInboxSnoozeCron,
  registerShareLinkExpiryCron,
  registerTrashCron,
} from "./crons";

export interface UpkeepDeps {
  restoreInterruptedScreenshotThemes: () => Promise<void>;
  registerTrashCron: () => void;
  registerInboxSnoozeCron: () => void;
  registerShareLinkExpiryCron: () => void;
  registerCacheMaintenanceCron: () => void;
}

const liveDeps: UpkeepDeps = {
  restoreInterruptedScreenshotThemes,
  registerTrashCron,
  registerInboxSnoozeCron,
  registerShareLinkExpiryCron,
  registerCacheMaintenanceCron,
};

export async function startUpkeep(deps: UpkeepDeps = liveDeps): Promise<void> {
  /** A screenshot cut short by the last quit leaves a signed-in Source on the theme it was shot in. */
  await deps
    .restoreInterruptedScreenshotThemes()
    .catch((cause: unknown) =>
      log.warn("[pond] screenshot theme restore failed", cause),
    );
  deps.registerTrashCron();
  deps.registerInboxSnoozeCron();
  deps.registerShareLinkExpiryCron();
  deps.registerCacheMaintenanceCron();
}
