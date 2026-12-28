import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";

const store = new Store({ open: false });

/** The dialog that adds an album or Drive folder from its link. */
export const linkFolderFlow = {
  open(): void {
    store.setState((state) => (state.open ? state : { open: true }));
  },
  close(): void {
    store.setState((state) => (state.open ? { open: false } : state));
  },
};

export function useLinkFolderOpen(): boolean {
  return useSelector(store, (state) => state.open);
}
