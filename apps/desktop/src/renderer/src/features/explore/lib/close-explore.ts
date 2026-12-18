import { lastGridHrefOutsideInbox } from "@/features/library/view-state";
import { getAppHistory } from "@/shared/lib/app-router";

/** Explore adds no history of its own, so one step back is the page that opened it: the rail, a Folder, or Show in Explore on a Save. */
export function closeExplore(): void {
  const history = getAppHistory();
  if (!history) return;
  if (history.canGoBack()) {
    history.back();
  } else {
    history.push(lastGridHrefOutsideInbox());
  }
}
