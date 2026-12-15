import { sourceLabel } from "@pond/schema/sources";
import type { ExternalSource } from "@pond/schema/sources";
import type { SectionConfig } from "@/features/settings/components/engine";
import {
  downloadsLoadFailed,
  downloadsLoadFailedGroup,
  useSourceCustomBinding,
} from "@/features/settings/components/sections/downloads";
import { imageDownloadGroups } from "@/features/settings/lib/config-images";
import { videoDownloadGroups } from "@/features/settings/lib/config-videos";
import { sourceDownloadControls } from "@/features/settings/lib/download-sources";
import { group } from "@/features/settings/lib/engine-types";

function downloadKinds(images: boolean, videos: boolean): string {
  if (images && videos) return "Image and video";
  return videos ? "Video" : "Image";
}

export function sourceDownloadsSection(source: ExternalSource): SectionConfig {
  const label = sourceLabel(source);
  const { images, videos } = sourceDownloadControls(source);
  const useCustom = () => useSourceCustomBinding(source);
  return {
    title: label,
    description: `${downloadKinds(images, videos)} downloads for Saves from ${label}.`,
    keywords: [
      "downloads",
      "harvesting",
      ...(images ? ["images"] : []),
      ...(videos ? ["videos"] : []),
      label,
    ],
    groups: [
      downloadsLoadFailedGroup,
      group.with(useCustom, {
        visible: (v) => !downloadsLoadFailed(v),
        items: [
          {
            control: "switch",
            key: "useGlobal",
            title: "Use Global Settings",
            description:
              "Switching this off uses this site's own download settings.",
          },
        ],
      }),
      ...imageDownloadGroups(source),
      ...videoDownloadGroups(source),
    ],
  };
}
