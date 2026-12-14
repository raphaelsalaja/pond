import type { NoteLockStatus, NoteLockTouchId } from "@shared/locked-note";
import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";

/**
 * Whether this Library has a Lock Password and whether its locked Notes are
 * open. The main process holds the key and says when either changes; null
 * until it first answers.
 */
const store = new Store<NoteLockStatus | null>(null);
/** Touch ID on this Mac; "unavailable" until the main process says otherwise, so no control flashes in. */
const touchIdStore = new Store<NoteLockTouchId>("unavailable");
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  window.pond.onNoteLock((status) => {
    store.setState(() => status);
    void refreshNoteLockTouchId();
  });
  void refreshNoteLockStatus();
  void refreshNoteLockTouchId();
}

export async function refreshNoteLockStatus(): Promise<void> {
  try {
    const status = await window.pond.query("saves.noteLockStatus", {});
    store.setState(() => status);
  } catch {
    /** A failed read leaves locked Notes shown as closed, which is the safe side. */
  }
}

export async function refreshNoteLockTouchId(): Promise<void> {
  try {
    const touchId = await window.pond.query("saves.noteLockTouchId", {});
    touchIdStore.setState(() => touchId);
  } catch {
    /** A failed read hides Touch ID; the Lock Password still works. */
    touchIdStore.setState(() => "unavailable");
  }
}

export function useNoteLockStatus(): NoteLockStatus | null {
  listen();
  return useSelector(store, (state) => state);
}

export function useNoteLockTouchId(): NoteLockTouchId {
  listen();
  return useSelector(touchIdStore, (state) => state);
}
