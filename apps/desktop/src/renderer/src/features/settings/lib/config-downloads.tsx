import { DOWNLOAD_SOURCE_IDS, sourceLabel } from "@pond/schema/sources";
import type { SectionConfig } from "@/features/settings/components/engine";
import { DownloadSources } from "@/features/settings/components/sections/download-sources";
import { downloadsLoadFailedGroup } from "@/features/settings/components/sections/downloads";
import { imageDownloadGroups } from "@/features/settings/lib/config-images";
import { videoDownloadGroups } from "@/features/settings/lib/config-videos";

export const downloadsSection: SectionConfig = {
  title: "Downloads",
  description:
    "How Pond saves images and videos. Shared by every computer that opens this Library.",
  keywords: [
    "images",
    "videos",
    "resolution",
    "format",
    "quality",
    "metadata",
    "carousel",
    "split",
    "codec",
    "subtitles",
    "sponsorblock",
    "missing",
    "overrides",
    "sites",
    "sources",
    ...DOWNLOAD_SOURCE_IDS.map(sourceLabel),
  ],
  groups: [
    downloadsLoadFailedGroup,
    ...imageDownloadGroups(),
    ...videoDownloadGroups(),
    {
      title: "Site Overrides",
      anchor: "site-overrides",
      render: () => <DownloadSources />,
    },
  ],
};
