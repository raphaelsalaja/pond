import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";

interface SettingsDialogState {
  open: boolean;
  /** The page's path, such as `downloads` or `sources-youtube`. */
  section: string;
  /** The row or part of the page to scroll to. */
  hash: string | null;
  /** Bumps on every open, so asking for the same row again scrolls to it again. */
  request: number;
}

const store = new Store<SettingsDialogState>({
  open: false,
  section: "",
  hash: null,
  request: 0,
});

export const settingsDialog = {
  open(section: string, hash: string | null): void {
    store.setState((state) => ({
      open: true,
      section,
      hash,
      request: state.request + 1,
    }));
  },
  close(): void {
    store.setState((state) => ({ ...state, open: false }));
  },
  get(): SettingsDialogState {
    return store.state;
  },
};

export function useSettingsDialog(): SettingsDialogState {
  return useSelector(store, (state) => state);
}
