import { powerMonitor } from "electron";
import { mediaWarmPauseReason } from "../media-warm/policy";
import type { ThermalState } from "../media-warm/policy";
import { currentLibrary } from "../open-library";
import { binariesAvailable } from "../refresh/binaries";
import { computeFingerprint } from "./fingerprint-compute";
import { clearUnavailableFingerprints } from "./fingerprints";
import { createLibraryFingerprintWorker } from "./library-fingerprint-worker";
import type { LibraryFingerprintWorker } from "./library-fingerprint-worker";

/** The open Library's worker. Each Library that is open gets its own. */
let worker: LibraryFingerprintWorker | null = null;
let started = false;
/** Counts starts, so one that was stopped while its Library opened makes no worker. */
let generation = 0;
let thermal: ThermalState = "unknown";

function onThermalStateChange(event: { state: ThermalState }): void {
  thermal = event.state;
  kickFingerprintWorker();
}

/** Same gate as media warming: never on battery, never while hot, and only once the user has been idle for a moment. */
function paused(): boolean {
  return (
    mediaWarmPauseReason({
      idleSeconds: powerMonitor.getSystemIdleTime(),
      onBattery: powerMonitor.isOnBatteryPower(),
      thermal,
      manual: false,
    }) !== null
  );
}

/** Called when a Save's files may have changed; the worker wakes, drains what is new, and goes back to sleep. */
export function kickFingerprintWorker(): void {
  worker?.kick();
}

export async function startFingerprintWorker(): Promise<void> {
  if (started) return;
  started = true;
  const current = generation;
  thermal =
    process.platform === "darwin"
      ? powerMonitor.getCurrentThermalState()
      : "unknown";
  powerMonitor.on("on-ac", kickFingerprintWorker);
  powerMonitor.on("resume", kickFingerprintWorker);
  if (process.platform === "darwin") {
    powerMonitor.on("thermal-state-change", onThermalStateChange);
  }
  /** The Library is read once, here: the worker stays with it until it is stopped. */
  const library = await currentLibrary();
  if (current !== generation) return;
  if (binariesAvailable().ffmpeg) clearUnavailableFingerprints(library.db.$raw);
  worker = createLibraryFingerprintWorker({
    library,
    compute: computeFingerprint,
    paused,
  });
}

export function stopFingerprintWorker(): void {
  started = false;
  generation += 1;
  worker?.stop();
  worker = null;
  powerMonitor.off("on-ac", kickFingerprintWorker);
  powerMonitor.off("resume", kickFingerprintWorker);
  if (process.platform === "darwin") {
    powerMonitor.off("thermal-state-change", onThermalStateChange);
  }
}
