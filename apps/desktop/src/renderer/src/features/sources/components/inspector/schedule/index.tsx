import { Select, Settings, Switch } from "@pond/ui";
import type { SourceTargetInput } from "@shared/account-contracts";
import { messages } from "@shared/i18n";
import { describeSyncSchedule } from "@shared/sync-schedule";
import { useState } from "react";
import type { ReactNode } from "react";
import {
  FETCH_INTERVAL_HOURS,
  intervalLabel,
} from "@/features/sources/lib/fetch-prefs";
import type { SourceFetchPrefs } from "@/features/sources/lib/fetch-prefs";
import { openSettings } from "@/shared/lib/open-settings";
import { notify } from "@/shared/lib/toast";
import { usePrefs } from "@/shared/state/prefs";

const t = messages("sources");

const DEFAULT = "default";

interface ScheduleDraft {
  paused: boolean;
  intervalHours: number | null;
}

export function SourceSchedule({
  target,
  sync,
  onChanged,
  actions,
}: {
  target: SourceTargetInput;
  sync: SourceFetchPrefs;
  onChanged: () => void;
  actions: ReactNode;
}) {
  const [prefs] = usePrefs("sync");
  const schedule = prefs.cron;
  const [draft, setDraft] = useState<ScheduleDraft>({
    paused: sync.paused === true,
    intervalHours: sync.intervalHours ?? null,
  });
  const save = async (next: ScheduleDraft) => {
    const previous = draft;
    setDraft(next);
    const result = await window.pond.query("sources.setSchedule", {
      ...target,
      ...next,
    });
    if (!result.ok) {
      setDraft(previous);
      notify({
        id: "source-schedule",
        title: t("scheduleSaveFailedMessage"),
      });
      return;
    }
    onChanged();
  };
  const off = !schedule.enabled;
  const items = [
    { value: DEFAULT, label: t("scheduleDefaultLabel") },
    ...FETCH_INTERVAL_HOURS.map((hours) => ({
      value: String(hours),
      label: intervalLabel(hours),
    })),
  ];
  const value =
    draft.intervalHours === null ? DEFAULT : String(draft.intervalHours);
  const follows = value === DEFAULT;
  const scheduleText = describeSyncSchedule(schedule);
  /** Keyed because `t.parts` hands it back inside an array. */
  const scheduleLink = (
    <Settings.InlineLink key="link" onClick={() => openSettings("schedule")}>
      {t("globalScheduleLinkText")}
    </Settings.InlineLink>
  );
  return (
    <>
      <Settings.List>
        <Settings.Item>
          <Settings.ItemDetails>
            <Settings.ItemTitle>
              {t("automaticFetchingTitle")}
            </Settings.ItemTitle>
            <Settings.ItemDescription>
              {off
                ? t.parts("automaticOffDescription", { link: scheduleLink })
                : t("automaticOnDescription")}
            </Settings.ItemDescription>
          </Settings.ItemDetails>
          <Settings.ItemControl>
            <Switch.Root
              aria-label={t("automaticFetchingTitle")}
              checked={!off && !draft.paused}
              disabled={off}
              onCheckedChange={(checked) =>
                void save({ ...draft, paused: !checked })
              }
            />
          </Settings.ItemControl>
        </Settings.Item>
        <Settings.Item disabled={off || draft.paused}>
          <Settings.ItemDetails>
            <Settings.ItemTitle>{t("fetchIntervalTitle")}</Settings.ItemTitle>
            <Settings.ItemDescription>
              {off
                ? t("intervalInactiveDescription")
                : draft.paused
                  ? t(
                      follows
                        ? "intervalFollowsDescription"
                        : "intervalOverridesDescription",
                      { schedule: scheduleText },
                    )
                  : t.parts(
                      follows
                        ? "intervalFollowsLinkDescription"
                        : "intervalOverridesLinkDescription",
                      { link: scheduleLink, schedule: scheduleText },
                    )}
            </Settings.ItemDescription>
          </Settings.ItemDetails>
          <Settings.ItemControl>
            <Select.Root
              value={value}
              disabled={off || draft.paused}
              onValueChange={(next) => {
                if (!next) return;
                void save({
                  ...draft,
                  intervalHours: next === DEFAULT ? null : Number(next),
                });
              }}
            >
              <Select.Trigger aria-label={t("fetchIntervalTitle")}>
                <Select.Value>
                  {(selected: string) =>
                    items.find((item) => item.value === selected)?.label ??
                    selected
                  }
                </Select.Value>
              </Select.Trigger>
              <Select.Portal>
                <Select.Positioner sideOffset={6}>
                  <Select.Popup>
                    <Select.Items items={items} />
                  </Select.Popup>
                </Select.Positioner>
              </Select.Portal>
            </Select.Root>
          </Settings.ItemControl>
        </Settings.Item>
      </Settings.List>
      <Settings.Section>
        <Settings.SectionTitle>{t("fetchNowTitle")}</Settings.SectionTitle>
        {actions}
      </Settings.Section>
    </>
  );
}
