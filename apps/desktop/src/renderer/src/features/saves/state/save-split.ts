import type { Prefs } from "@pond/schema";
import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";

export type SaveSplitLayout = Prefs["viewer"]["splitLayout"];

interface SaveSplitState {
  /** How an open Save shares the Library. It stays on, so every Save opens the same way until it is turned off. */
  layout: SaveSplitLayout;
  /** The viewer pane's width in pixels, or `null` for its default share of the row. */
  width: number | null;
  /** Whether the Library on screen honors the layout: the grid does, Inbox review and other pages cover it. */
  active: boolean;
}

const store = new Store<SaveSplitState>({
  layout: "off",
  width: null,
  active: false,
});

/**
 * The split between the Library grid and the open Save. While it is active,
 * the grid stays live beside the viewer: selecting a Save shows it there, and
 * the grid keeps its keys while it has focus. The app remembers the layout
 * and the pane's width.
 */
export const saveSplit = {
  layout(): SaveSplitLayout {
    return store.state.layout;
  },
  setLayout(layout: SaveSplitLayout): void {
    store.setState((s) => (s.layout === layout ? s : { ...s, layout }));
  },
  toggle(): void {
    saveSplit.setLayout(store.state.layout === "off" ? "side" : "off");
  },
  width(): number | null {
    return store.state.width;
  },
  setWidth(width: number | null): void {
    const next = width === null ? null : Math.round(width);
    store.setState((s) => (s.width === next ? s : { ...s, width: next }));
  },
  /** Whether an open Save shows beside the grid instead of over it. */
  active(): boolean {
    return store.state.active;
  },
  setActive(active: boolean): void {
    store.setState((s) => (s.active === active ? s : { ...s, active }));
  },
  /** Calls `listener` after the layout or the pane's width changes. */
  subscribe(listener: () => void): () => void {
    let { layout, width } = store.state;
    const subscription = store.subscribe(() => {
      const next = store.state;
      if (next.layout === layout && next.width === width) return;
      layout = next.layout;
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
