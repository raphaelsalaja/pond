import type { SectionConfig } from "@/features/settings/components/engine";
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
  ],
  groups: [
    downloadsLoadFailedGroup,
    ...imageDownloadGroups(),
    ...videoDownloadGroups(),
  ],
};
