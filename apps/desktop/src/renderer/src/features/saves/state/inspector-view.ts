import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";

export type InspectorView = "details" | "related";

/** Lives outside the Details pane, so another surface can open a Save straight onto Related. */
const store = new Store<InspectorView>("details");

export function showInspectorView(view: InspectorView): void {
  store.setState(() => view);
}

export function useInspectorView(): InspectorView {
  return useSelector(store, (view) => view);
}
