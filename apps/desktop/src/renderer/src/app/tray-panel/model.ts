import type {
  TrayPanelActivityItem,
  TrayPanelSnapshot,
} from "../../../../shared/tray-panel-contracts";

export function trayPanelStatusLabel(
  snapshot: Pick<TrayPanelSnapshot, "paused" | "ingesting" | "inflight">,
): string {
  const { paused, ingesting, inflight } = snapshot;
  if (paused) return "Paused";
  if (ingesting <= 0) return "Up to date";
  if (inflight <= 0) {
    return ingesting === 1 ? "1 waiting" : `${ingesting} waiting`;
  }
  if (inflight >= ingesting) {
    return ingesting === 1 ? "Saving 1 item" : `Saving ${ingesting} items`;
  }
  return `Saving ${inflight} of ${ingesting}`;
}

export function activityDetail(item: TrayPanelActivityItem): string {
  if (item.state === "failed") return item.error ?? "Couldn't finish saving";
  if (item.state === "retrying")
    return item.stage ? `${item.stage} · retrying` : "Retrying";
  if (item.state === "waiting") return "Waiting in queue";
  return item.stage ?? "Saving";
}
