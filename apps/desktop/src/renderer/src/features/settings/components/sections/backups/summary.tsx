import { Settings } from "@pond/ui";
import { useQuery } from "@tanstack/react-query";
import { systemLocale } from "@/shared/lib/system-locale";
import { usePrefs } from "@/shared/state/prefs";

type LastBackupState = "loading" | "error" | "ready";

interface LastBackup {
  path: string;
  completedAt: string;
}

/** The open library's last backup, or null once it's known there isn't one. */
export function useLastBackup() {
  /** Prefs stay live, so a backup made from the menu shows here at once. */
  const [storage, , loaded] = usePrefs("storage");
  const snapshot = useQuery({
    queryKey: ["storage-snapshot"],
    queryFn: () => window.pond.query("storage.snapshot", {}),
  });
  const state: LastBackupState =
    snapshot.isError && !snapshot.data
      ? "error"
      : !loaded || !snapshot.data
        ? "loading"
        : "ready";
  const backup =
    storage.lastBackup?.libraryRoot === snapshot.data?.libraryRoot
      ? storage.lastBackup
      : null;
  return { state, backup };
}

function lastBackupCopy(
  backup: LastBackup | null,
  state: LastBackupState,
): string {
  if (state === "loading") return "Checking this library's backups.";
  if (state === "error") {
    return "Couldn't read this library's backups. Reopen Storage to retry.";
  }
  return backup
    ? `${new Date(backup.completedAt).toLocaleString(systemLocale)} · ${backup.path}`
    : "No backup recorded for this library yet.";
}

export function LastBackupRow({
  backup,
  state,
}: {
  backup: LastBackup | null;
  state: LastBackupState;
}) {
  return (
    <Settings.Item>
      <Settings.ItemDetails>
        <Settings.ItemTitle>Last Backup</Settings.ItemTitle>
        <Settings.ItemDescription
          status={
            state === "error" ? "error" : state === "ready" ? "on" : undefined
          }
        >
          {lastBackupCopy(backup, state)}
        </Settings.ItemDescription>
      </Settings.ItemDetails>
    </Settings.Item>
  );
}
