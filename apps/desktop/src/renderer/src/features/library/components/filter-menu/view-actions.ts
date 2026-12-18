import { messages } from "@shared/i18n";
import { savedViews } from "@/features/library/state/saved-views";
import {
  setSemanticQuery,
  setVisualProbe,
  updateLocalFilters,
} from "@/features/library/state/view-store";
import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";

const t = messages("libraryMenus");

export function saveViewLabel(activeViewId: string | null): string {
  return activeViewId ? t("filterUpdateViewLabel") : t("filterSaveViewLabel");
}

function fail(title: string) {
  return (cause: unknown) =>
    notify({
      id: "save-filter-view",
      title,
      description: errorCopy(cause, t("tryAgainMessage")),
    });
}

export function saveFilterView(activeViewId: string | null): void {
  if (activeViewId) {
    void savedViews
      .updateCurrent(activeViewId)
      .catch(fail(t("filterUpdateViewFailedMessage")));
    return;
  }
  void savedViews
    .create({ kind: "saved_view", name: t("untitledName") })
    .then((view) => savedViews.startEditing(view.id))
    .catch(fail(t("filterSaveViewFailedMessage")));
}

export function clearFilters(): void {
  updateLocalFilters([]);
  setSemanticQuery(null);
  setVisualProbe(null);
}
