import type { Source } from "@pond/schema/db";
import { startConnect, startWatch } from "@/features/sources/lib/create";
import type { SourceDetailsPage } from "@/features/sources/state/source-detail";
import { sourceDetail } from "@/features/sources/state/source-detail";
import { sourceNewMenu } from "@/features/sources/state/source-new-menu";
import { getAppHistory, getAppRouter } from "@/shared/lib/app-router";
import { settingsDialog } from "@/shared/state/settings-dialog";

export type SourcesIntent =
  | { type: "new-source" }
  | { type: "connect"; source: Source }
  | { type: "watch"; source: Source }
  | { type: "inspect-account"; id: string; page?: SourceDetailsPage }
  | { type: "inspect-watch"; id: string; page?: SourceDetailsPage }
  | { type: "inspect-folder"; id: string };

export function openSources(intent?: SourcesIntent): void {
  if (settingsDialog.get().open) settingsDialog.close();
  if (intent?.type === "inspect-account") {
    if (intent.page) {
      sourceDetail.openAccount(intent.id, intent.page);
    } else {
      sourceDetail.openAccount(intent.id);
    }
    return;
  }
  if (intent?.type === "inspect-watch") {
    if (intent.page) {
      sourceDetail.openWatch(intent.id, intent.page);
    } else {
      sourceDetail.openWatch(intent.id);
    }
    return;
  }
  if (intent?.type === "inspect-folder") {
    sourceDetail.openFolder(intent.id);
    return;
  }
  const router = getAppRouter();
  if (router && router.state.location.pathname !== "/sources") {
    getAppHistory()?.push("/sources");
  }
  if (!intent) return;
  switch (intent.type) {
    case "new-source":
      sourceNewMenu.open();
      return;
    case "connect":
      void startConnect(intent.source);
      return;
    case "watch":
      startWatch(intent.source);
      return;
  }
}
