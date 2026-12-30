import { powerMonitor } from "electron";
import log from "electron-log/main.js";
import type { MediaWarmSnapshot } from "../../../shared/library-health-contracts";
import type { MediaIndexPauseReason } from "../../../shared/media-index";
import { currentLibrary, inKeptLibrary } from "../open-library";
import { runEnsurePoster } from "../pipeline/workers/ensure-poster";
import {
  createLibraryMediaWarmer,
  idleMediaWarmSnapshot,
} from "./library-media-warmer";
import type { LibraryMediaWarmer } from "./library-media-warmer";
import { mediaWarmPauseReason } from "./policy";
import type { ThermalState } from "./policy";

/** The open Library's warmer. Each Library that is open gets its own. */
let warmer: LibraryMediaWarmer | null = null;
let making: Promise<LibraryMediaWarmer> | null = null;
/** Counts stops, so a warmer made for a Library that closed meanwhile is never kept. */
let generation = 0;
let listening = false;
let thermal: ThermalState = "unknown";

function currentThermalState(): ThermalState {
  if (process.platform !== "darwin") return "unknown";
  return powerMonitor.getCurrentThermalState();
}

function kick(): void {
  warmer?.kick();
}

function onThermalStateChange(event: { state: ThermalState }): void {
  thermal = event.state;
  kick();
}

function systemPauseReason(): MediaIndexPauseReason | null {
  return mediaWarmPauseReason({
    idleSeconds: powerMonitor.getSystemIdleTime(),
    onBattery: powerMonitor.isOnBatteryPower(),
    thermal,
    manual: false,
  });
}

/** The open Library's warmer, made the first time it is needed. */
function openLibraryWarmer(): Promise<LibraryMediaWarmer> {
  if (warmer) return Promise.resolve(warmer);
  if (making) return making;
  const current = generation;
  const pending = (async () => {
    /** The Library is read once, here: the warmer stays with it until it is stopped. */
    const library = await currentLibrary().finally(() => {
      if (making === pending) making = null;
    });
    const made = createLibraryMediaWarmer({
      library,
      pauseReason: systemPauseReason,
      /** A tick woken by the computer waking starts in no Library, and both edits need this one. */
      ensurePoster: (saveId) =>
        inKeptLibrary(library, async () => {
          await runEnsurePoster(saveId);
        }),
      writeBlurhash: (save) =>
        inKeptLibrary(library, async () => {
          const { writeSaveBlurhash } = await import("../save-blurhash");
          await writeSaveBlurhash(save);
        }),
    });
    if (current === generation) warmer = made;
    else made.stop();
    return made;
  })();
  making = pending;
  return pending;
}

export function startMediaWarmer(): void {
  if (listening) return;
  listening = true;
  thermal = currentThermalState();
  powerMonitor.on("on-ac", kick);
  powerMonitor.on("on-battery", kick);
  powerMonitor.on("resume", kick);
  if (process.platform === "darwin") {
    powerMonitor.on("thermal-state-change", onThermalStateChange);
  }
  openLibraryWarmer()
    .then((made) => made.start())
    .catch((cause: unknown) =>
      log.warn("[pond media-index] failed to start", cause),
    );
}

export function stopMediaWarmer(): void {
  generation += 1;
  listening = false;
  warmer?.stop();
  warmer = null;
  making = null;
  powerMonitor.off("on-ac", kick);
  powerMonitor.off("on-battery", kick);
  powerMonitor.off("resume", kick);
  if (process.platform === "darwin") {
    powerMonitor.off("thermal-state-change", onThermalStateChange);
  }
}

export function mediaWarmSnapshot(): MediaWarmSnapshot {
  return warmer?.snapshot() ?? idleMediaWarmSnapshot();
}

/** Runs outside idle-time pacing because it answers an explicit request. */
export async function retryMediaWarm(
  saveIds: ReadonlyArray<string>,
): Promise<number> {
  return (await openLibraryWarmer()).retry(saveIds);
}
