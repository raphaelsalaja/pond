import type { Prefs } from "@pond/schema";
import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";

export type SaveSplitLayout = Prefs["viewer"]["splitLayout"];

type SaveSplitOnLayout = Prefs["viewer"]["splitLastLayout"];

interface SaveSplitState {
  /** How an open Save shares the Library. It stays on, so every Save opens the same way until it is turned off. */
  layout: SaveSplitLayout;
  /** The layout the split turns back on with. */
  last: SaveSplitOnLayout;
  /** The viewer pane's width in pixels, or `null` for its default share of the row. */
  width: number | null;
  /** Whether the Library on screen honors the layout: the grid does, Inbox review and other pages cover it. */
  active: boolean;
}

const store = new Store<SaveSplitState>({
  layout: "off",
  last: "side",
  width: null,
  active: false,
});

/**
 * The split between the Library grid and the open Save. While it is active,
 * selecting a Save shows it in the viewer. Side by Side keeps the grid live
 * beside the viewer, with its keys while it has focus; Filmstrip puts the
 * viewer above a strip of the grid's thumbnails. The app remembers the
 * layout and the pane's width.
 */
export const saveSplit = {
  layout(): SaveSplitLayout {
    return store.state.layout;
  },
  /** The layout the split turns back on with. */
  last(): SaveSplitOnLayout {
    return store.state.last;
  },
  setLayout(layout: SaveSplitLayout): void {
    store.setState((s) => {
      const last = layout === "off" ? s.last : layout;
      return s.layout === layout && s.last === last
        ? s
        : { ...s, layout, last };
    });
  },
  /** Restores the layout the split turns back on with, without turning it on. */
  setLast(last: SaveSplitOnLayout): void {
    store.setState((s) => (s.last === last ? s : { ...s, last }));
  },
  toggle(): void {
    const { layout, last } = store.state;
    saveSplit.setLayout(layout === "off" ? last : "off");
  },
  width(): number | null {
    return store.state.width;
  },
  setWidth(width: number | null): void {
    const next = width === null ? null : Math.round(width);
    store.setState((s) => (s.width === next ? s : { ...s, width: next }));
  },
  /** Whether an open Save shares the Library with the grid instead of covering it. */
  active(): boolean {
    return store.state.active;
  },
  /** Whether the grid stays in view beside the open Save, and takes its keys and commands while it has focus. */
  besideGrid(): boolean {
    return store.state.active && store.state.layout === "side";
  },
  setActive(active: boolean): void {
    store.setState((s) => (s.active === active ? s : { ...s, active }));
  },
  /** Calls `listener` after the layout, the one it turns back on with, or the pane's width changes. */
  subscribe(listener: () => void): () => void {
    let { layout, last, width } = store.state;
    const subscription = store.subscribe(() => {
      const next = store.state;
      if (next.layout === layout && next.last === last && next.width === width)
        return;
      layout = next.layout;
      last = next.last;
      width = next.width;
      listener();
    });
    return () => subscription.unsubscribe();
  },
};

export function useSaveSplitLayout(): SaveSplitLayout {
  return useSelector(store, (s) => s.layout);
}

export function useSaveSplitWidth(): number | null {
  return useSelector(store, (s) => s.width);
}
