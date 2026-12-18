import { sourceLabel } from "@pond/schema/sources";
import type { ExternalSource } from "@pond/schema/sources";
import { Settings } from "@pond/ui";
import { messages } from "@shared/i18n";
import type { ReactNode } from "react";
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
import { openSettings } from "@/shared/lib/open-settings";

const t = messages("sources");

function sectionDescription(
  images: boolean,
  videos: boolean,
  source: string,
): string {
  if (images && videos) return t("downloadsImageVideoDescription", { source });
  return videos
    ? t("downloadsVideoDescription", { source })
    : t("downloadsImageDescription", { source });
}

function globalSettingsDescription(
  images: boolean,
  videos: boolean,
): ReactNode {
  const anchor = videos && !images ? "videos" : undefined;
  return (
    <>
      {t.parts("useGlobalSettingsDescription", {
        link: (
          <Settings.InlineLink
            key="link"
            onClick={() => openSettings("downloads", anchor)}
          >
            {t("globalDownloadSettingsLinkText")}
          </Settings.InlineLink>
        ),
      })}
    </>
  );
}

export function sourceDownloadsSection(source: ExternalSource): SectionConfig {
  const label = sourceLabel(source);
  const { images, videos } = sourceDownloadControls(source);
  const useCustom = () => useSourceCustomBinding(source);
  return {
    title: label,
    description: sectionDescription(images, videos, label),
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
            title: t("useGlobalSettingsTitle"),
            description: globalSettingsDescription(images, videos),
          },
        ],
      }),
      ...imageDownloadGroups(source),
      ...videoDownloadGroups(source),
    ],
  };
}
