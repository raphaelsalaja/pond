import { powerMonitor } from "electron";
import { IPC } from "../../../shared/constants";
import { broadcast } from "../../lib/broadcast";
import { currentLibraryKey, lockNotesNow, onNoteLockChange } from "./session";

/** Locked Notes close after this long with no keyboard or mouse use anywhere on the computer. */
export const NOTE_LOCK_IDLE_SECONDS = 10 * 60;
const IDLE_CHECK_MS = 60_000;

let started = false;

/**
 * Tells every window when locked Notes open or close, and closes them when
 * the computer sleeps, its screen locks, or it sits idle.
 */
export function startNoteLockSession(): void {
  if (started) return;
  started = true;
  onNoteLockChange((status) => broadcast(IPC.noteLockChanged, status));
  powerMonitor.on("suspend", lockNotesNow);
  powerMonitor.on("lock-screen", lockNotesNow);
  setInterval(() => {
    if (!currentLibraryKey()) return;
    if (powerMonitor.getSystemIdleTime() >= NOTE_LOCK_IDLE_SECONDS) {
      lockNotesNow();
    }
  }, IDLE_CHECK_MS).unref();
}
