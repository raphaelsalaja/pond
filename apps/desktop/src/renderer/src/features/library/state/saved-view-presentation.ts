import type { Prefs } from "@pond/schema";
import { savePrefsSection } from "@/shared/state/prefs";

export type SavedViewPresentation = Prefs["savedViewViews"][string];

/** Saves only these fields; main merges them into what the Library has now. */
export function saveSavedViewPresentation(
  id: string,
  patch: Partial<SavedViewPresentation>,
): Promise<void> {
  return savePrefsSection("savedViewViews", { [id]: patch });
}
