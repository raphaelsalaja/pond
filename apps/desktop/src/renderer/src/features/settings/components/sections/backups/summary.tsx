import { Settings } from "@pond/ui";
import { useQuery } from "@tanstack/react-query";
import { systemLocale } from "@/shared/lib/system-locale";
import { usePrefs } from "@/shared/state/prefs";

function lastBackupCopy(
  backup: { path: string; completedAt: string } | null,
  state: "loading" | "error" | "ready",
): string {
  if (state === "loading") return "Checking this library's backups.";
  if (state === "error") {
    return "Couldn't read this library's backups. Reopen Backups to retry.";
  }
  return backup
    ? `${new Date(backup.completedAt).toLocaleString(systemLocale)} · ${backup.path}`
    : "No backup recorded for this library yet.";
}

export function BackupSummary() {
  /** Prefs stay live, so a backup made from the menu shows here at once. */
  const [storage, , loaded] = usePrefs("storage");
  const snapshot = useQuery({
    queryKey: ["storage-snapshot"],
    queryFn: () => window.pond.query("storage.snapshot", {}),
  });
  const state =
    snapshot.isError && !snapshot.data
      ? "error"
      : !loaded || !snapshot.data
        ? "loading"
        : "ready";
  const lastBackup =
    storage.lastBackup?.libraryRoot === snapshot.data?.libraryRoot
      ? storage.lastBackup
      : null;

  return (
    <Settings.List>
      <Settings.Item>
        <Settings.ItemDetails>
          <Settings.ItemTitle>Last Backup</Settings.ItemTitle>
          <Settings.ItemDescription>
            {lastBackupCopy(lastBackup, state)}
          </Settings.ItemDescription>
        </Settings.ItemDetails>
      </Settings.Item>
    </Settings.List>
  );
}
