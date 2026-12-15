import type { SectionConfig } from "@/features/settings/components/engine";
import { ScheduleSourceOverrides } from "@/features/settings/components/sections/schedule-overrides";
import { lazyWithPreload } from "@/shared/lib/lazy-with-preload";

export const ScheduleSection = lazyWithPreload(() =>
  import("@/features/settings/components/sections/schedule").then(
    (module) => module.ScheduleSection,
  ),
);

export const scheduleSection: SectionConfig = {
  title: "Schedule",
  description:
    "Choose when Pond fetches updates from your accounts and watches.",
  keywords: ["harvesting", "fetch", "schedule", "sync", "interval", "sources"],
  groups: [
    {
      title: "Fetch Schedule",
      anchor: "schedule",
      render: () => <ScheduleSection />,
    },
    {
      anchor: "source-overrides",
      render: () => <ScheduleSourceOverrides />,
    },
  ],
};
