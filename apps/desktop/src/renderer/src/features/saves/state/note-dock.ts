import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";

/**
 * The one Note docked beside the Library. Docking another Note replaces it:
 * the old pane unmounts first, and its editor flushes its pending write as it
 * goes. The Library remembers it, with the pane's width, across restarts.
 */
const store = new Store<string | null>(null);

/** The pane's width in pixels, or `null` for its default share of the window. */
const widthStore = new Store<number | null>(null);

/** Each docked editor by Note id, which takes focus when the Library hands it back. */
const focusers = new Map<string, () => void>();
/** A Note asked for focus before its pane mounted, as when it is docked from the viewer. */
let pendingFocus: string | null = null;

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
    if (store.state === null) pendingFocus = null;
  },
  width(): number | null {
    return widthStore.state;
  },
  setWidth(width: number | null): void {
    const next = width === null ? null : Math.round(width);
    widthStore.setState(() => next);
  },
  /** Calls `listener` after the docked Note or the pane's width changes. */
  subscribe(listener: () => void): () => void {
    const docked = store.subscribe(listener);
    const width = widthStore.subscribe(listener);
    return () => {
      docked.unsubscribe();
      width.unsubscribe();
    };
  },
  /** Moves focus into the docked Note, or as soon as its pane mounts. Returns false when nothing is docked. */
  focus(): boolean {
    const id = store.state;
    if (id === null) return false;
    const focus = focusers.get(id);
    if (focus) focus();
    else pendingFocus = id;
    return true;
  },
  /** Registers a docked editor to take focus, and hands it a focus asked for before it mounted. */
  onFocus(id: string, focus: () => void): () => void {
    focusers.set(id, focus);
    if (pendingFocus === id) {
      pendingFocus = null;
      focus();
    }
    return () => {
      if (focusers.get(id) === focus) focusers.delete(id);
    };
  },
};

export function useDockedNoteId(): string | null {
  return useSelector(store, (state) => state);
}

export function useNoteDockWidth(): number | null {
  return useSelector(widthStore, (state) => state);
}
