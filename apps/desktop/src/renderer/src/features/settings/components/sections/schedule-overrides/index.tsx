/** Lists Accounts and Watches that pause or override the global fetch schedule. */
import { Settings } from "@pond/ui";
import {
  scheduleOverrideDescription,
  scheduleOverrides,
} from "@/features/settings/lib/schedule-overrides";
import { openSources, useAccounts, useWatches } from "@/features/sources";

export function ScheduleSourceOverrides() {
  const { accounts } = useAccounts();
  const { watches } = useWatches();
  const overrides = scheduleOverrides(accounts, watches);
  if (overrides.length === 0) return null;
  return (
    <>
      <Settings.SectionTitle>Source Overrides</Settings.SectionTitle>
      <Settings.List>
        {overrides.map((item) => (
          <Settings.ItemButton
            key={`${item.kind}-${item.id}`}
            onClick={() =>
              openSources({
                type:
                  item.kind === "account" ? "inspect-account" : "inspect-watch",
                id: item.id,
                page: "schedule",
              })
            }
          >
            <Settings.ItemDetails>
              <Settings.ItemTitle>{item.name}</Settings.ItemTitle>
              <Settings.ItemDescription>
                {scheduleOverrideDescription(item)}
              </Settings.ItemDescription>
            </Settings.ItemDetails>
          </Settings.ItemButton>
        ))}
      </Settings.List>
    </>
  );
}
