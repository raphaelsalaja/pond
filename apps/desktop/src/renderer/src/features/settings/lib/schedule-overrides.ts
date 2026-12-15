/** Summarizes Accounts and Watches that pause or override the global fetch schedule. */
import type { Source } from "@pond/schema";
import { sourceLabel } from "@pond/schema/sources";
import { watchHandleLabel } from "@pond/schema/watches";
import type { WatchKind } from "@pond/schema/watches";

export interface ScheduleOverrideTarget {
  kind: "account" | "watch";
  id: string;
  name: string;
  paused: boolean;
  intervalHours?: number;
}

interface AccountScheduleRow {
  id: string;
  source: Source;
  label?: string | null;
  handle?: string | null;
  sync: {
    paused?: boolean;
    intervalHours?: number;
  };
}

interface WatchScheduleRow {
  id: string;
  source: Source;
  kind?: WatchKind;
  handle: string;
  label?: string | null;
  sync: {
    paused?: boolean;
    intervalHours?: number;
  };
}

function accountDisplayName(row: AccountScheduleRow): string {
  const site = sourceLabel(row.source);
  if (row.label) return `${site} (${row.label})`;
  if (row.handle) {
    const handle = row.handle.startsWith("@") ? row.handle : `@${row.handle}`;
    return `${site} (${handle})`;
  }
  return site;
}

function watchDisplayName(row: WatchScheduleRow): string {
  const site = sourceLabel(row.source);
  const name = row.label || watchHandleLabel(row.handle, row.kind);
  return name ? `${site} (${name})` : site;
}

export function scheduleOverrides(
  accounts: ReadonlyArray<AccountScheduleRow>,
  watches: ReadonlyArray<WatchScheduleRow>,
): Array<ScheduleOverrideTarget> {
  const fromAccounts: Array<ScheduleOverrideTarget> = accounts.flatMap(
    (row) => {
      const paused = row.sync.paused === true;
      const intervalHours = row.sync.intervalHours;
      if (!paused && intervalHours === undefined) return [];
      return [
        {
          kind: "account",
          id: row.id,
          name: accountDisplayName(row),
          paused,
          intervalHours,
        },
      ];
    },
  );
  const fromWatches: Array<ScheduleOverrideTarget> = watches.flatMap((row) => {
    const paused = row.sync.paused === true;
    const intervalHours = row.sync.intervalHours;
    if (!paused && intervalHours === undefined) return [];
    return [
      {
        kind: "watch",
        id: row.id,
        name: watchDisplayName(row),
        paused,
        intervalHours,
      },
    ];
  });
  return [...fromAccounts, ...fromWatches];
}

export function scheduleOverrideDescription(
  override: ScheduleOverrideTarget,
): string {
  if (override.paused) return "Paused";
  const hours = override.intervalHours;
  if (hours === undefined) return "Custom schedule";
  if (hours === 168) return "Every week";
  if (hours % 24 === 0) {
    const days = hours / 24;
    return days === 1 ? "Every day" : `Every ${days} days`;
  }
  return hours === 1 ? "Every hour" : `Every ${hours} hours`;
}
