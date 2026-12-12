import { DOWNLOAD_SOURCE_IDS, sourceLabel } from "@pond/schema/sources";
import type { SectionConfig } from "@/features/settings/components/engine";
import { DownloadSources } from "@/features/settings/components/sections/download-sources";
import { lazyWithPreload } from "@/shared/lib/lazy-with-preload";

export const ScheduleSection = lazyWithPreload(() =>
  import("@/features/settings/components/sections/schedule").then(
    (module) => module.ScheduleSection,
  ),
);

export const sourcesSection: SectionConfig = {
  title: "Sources",
  description:
    "Choose when Pond fetches updates and give a source its own download settings.",
  keywords: [
    "harvesting",
    "fetch",
    "schedule",
    "sync",
    "interval",
    "downloads",
    "overrides",
    ...DOWNLOAD_SOURCE_IDS.map(sourceLabel),
  ],
  groups: [
    {
      title: "Fetch Schedule",
      anchor: "schedule",
      render: () => <ScheduleSection />,
    },
    { title: "Download Settings", render: () => <DownloadSources /> },
  ],
};
