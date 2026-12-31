import { powerMonitor } from "electron";
import { IPC } from "../../../shared/constants";
import { broadcast } from "../../lib/broadcast";
import { anyNotesUnlocked, lockAllNotes, onNoteLockChange } from "./session";

/** Locked Notes close after this long with no keyboard or mouse use anywhere on the computer. */
const NOTE_LOCK_IDLE_SECONDS = 10 * 60;
const IDLE_CHECK_MS = 60_000;

let started = false;

/**
 * Tells a Library's windows when its locked Notes open or close, and closes every
 * Library's when the computer sleeps, its screen locks, or it sits idle.
 */
export function startNoteLockSession(): void {
  if (started) return;
  started = true;
  onNoteLockChange((status) => broadcast(IPC.noteLockChanged, status));
  powerMonitor.on("suspend", lockAllNotes);
  powerMonitor.on("lock-screen", lockAllNotes);
  setInterval(() => {
    if (!anyNotesUnlocked()) return;
    if (powerMonitor.getSystemIdleTime() >= NOTE_LOCK_IDLE_SECONDS) {
      lockAllNotes();
    }
  }, IDLE_CHECK_MS).unref();
}
