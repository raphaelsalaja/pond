import type Database from "better-sqlite3";
import { powerMonitor } from "electron";
import log from "electron-log/main.js";
import { getDb } from "../../db";
import { labelWork } from "../../lib/main-thread-work";
import { saveFile } from "../../paths";
import { mediaWarmPauseReason } from "../media-warm/policy";
import type { ThermalState } from "../media-warm/policy";
import { binariesAvailable } from "../refresh/binaries";
import { runFingerprintBatch } from "./fingerprint-batch";
import { computeFingerprint } from "./fingerprint-compute";
import {
  clearUnavailableFingerprints,
  deleteOrphanFingerprints,
  startSweep,
} from "./fingerprints";

const PAUSE_POLL_MS = 5000;
const BATCH_GAP_MS = 250;
const KICK_DELAY_MS = 2000;
/** Between searches that found nothing yet, long enough for queued clicks and queries to run. */
const SEARCH_GAP_MS = 30;
const GAP_AFTER = {
  classified: BATCH_GAP_MS,
  fingerprinted: BATCH_GAP_MS,
  searching: SEARCH_GAP_MS,
  stopped: PAUSE_POLL_MS,
};

let started = false;
let running = false;
let timer: NodeJS.Timeout | null = null;
let thermal: ThermalState = "unknown";
let swept = false;
let sweep = startSweep();
/** Files changed behind the current sweep, so another one follows it. */
let stale = false;
let rerun = false;

function schedule(delay: number): void {
  if (!started || timer) return;
  timer = setTimeout(() => {
    timer = null;
    void labelWork("fingerprints", tick);
  }, delay);
  timer.unref?.();
}

function markStale(): void {
  if (sweep.algorithm > 0 || sweep.after !== "") stale = true;
}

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

function ingestRunning(sqlite: Database.Database): boolean {
  return (
    sqlite
      .prepare("SELECT 1 FROM tasks WHERE status = 'running' LIMIT 1")
      .get() !== undefined
  );
}

async function tick(): Promise<void> {
  if (!started) return;
  if (running) {
    rerun = true;
    return;
  }
  running = true;
  rerun = false;
  try {
    const db = await getDb();
    const sqlite = db.$raw;
    if (paused() || ingestRunning(sqlite)) {
      schedule(PAUSE_POLL_MS);
      return;
    }
    const result = await runFingerprintBatch(sqlite, {
      resolvePath: saveFile,
      compute: computeFingerprint,
      shouldStop: () => !started || paused(),
      closing: () => !started,
      sweep,
    });
    if (result.state === "classified") markStale();
    if (result.state === "idle") {
      sweep = startSweep();
      if (stale) {
        stale = false;
        schedule(BATCH_GAP_MS);
        return;
      }
      if (!swept) {
        swept = true;
        deleteOrphanFingerprints(sqlite);
      }
      return;
    }
    schedule(GAP_AFTER[result.state]);
  } catch (error) {
    log.warn("[pond duplicates] fingerprint batch failed", error);
    schedule(PAUSE_POLL_MS);
  } finally {
    running = false;
    if (rerun) schedule(BATCH_GAP_MS);
  }
}

/** Called when a Save's files may have changed; the worker wakes, drains what is new, and goes back to sleep. */
export function kickFingerprintWorker(): void {
  swept = false;
  markStale();
  schedule(KICK_DELAY_MS);
}

export async function startFingerprintWorker(): Promise<void> {
  if (started) return;
  started = true;
  sweep = startSweep();
  stale = false;
  thermal =
    process.platform === "darwin"
      ? powerMonitor.getCurrentThermalState()
      : "unknown";
  powerMonitor.on("on-ac", kickFingerprintWorker);
  powerMonitor.on("resume", kickFingerprintWorker);
  if (process.platform === "darwin") {
    powerMonitor.on("thermal-state-change", onThermalStateChange);
  }
  if (binariesAvailable().ffmpeg) {
    const db = await getDb();
    clearUnavailableFingerprints(db.$raw);
  }
  schedule(KICK_DELAY_MS);
}

export function stopFingerprintWorker(): void {
  started = false;
  if (timer) clearTimeout(timer);
  timer = null;
  powerMonitor.off("on-ac", kickFingerprintWorker);
  powerMonitor.off("resume", kickFingerprintWorker);
  if (process.platform === "darwin") {
    powerMonitor.off("thermal-state-change", onThermalStateChange);
  }
}
