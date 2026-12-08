import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";

/**
 * The one Note docked beside the Library. It lives with the window, so
 * closing the window undocks it. Docking another Note replaces it: the old
 * pane unmounts first, and its editor flushes its pending write as it goes.
 */
const store = new Store<string | null>(null);

export const noteDock = {
  get(): string | null {
    return store.state;
  },
  dock(id: string): void {
    store.setState(() => id);
  },
  /** Undocks `id` only while it is still the docked Note, so a stale call leaves a newer dock alone. */
  undock(id?: string): void {
    store.setState((current) =>
      id === undefined || current === id ? null : current,
    );
  },
};

export function useDockedNoteId(): string | null {
  return useSelector(store, (state) => state);
}
