import type { NoteLockStatus } from "@shared/locked-note";
import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";

/**
 * Whether this Library has a Lock Password and whether its locked Notes are
 * open. The main process holds the key and says when either changes; null
 * until it first answers.
 */
const store = new Store<NoteLockStatus | null>(null);
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  window.pond.onNoteLock((status) => store.setState(() => status));
  void refreshNoteLockStatus();
}

export async function refreshNoteLockStatus(): Promise<void> {
  try {
    const status = await window.pond.query("saves.noteLockStatus", {});
    store.setState(() => status);
  } catch {
    /** A failed read leaves locked Notes shown as closed, which is the safe side. */
  }
}

export function useNoteLockStatus(): NoteLockStatus | null {
  listen();
  return useSelector(store, (state) => state);
}
