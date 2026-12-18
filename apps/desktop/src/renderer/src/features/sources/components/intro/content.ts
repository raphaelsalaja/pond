import { IconClock, IconEye, IconFolderOpen, IconUserPlus } from "@pond/icons";
import { messages } from "@shared/i18n";

const t = messages("onboarding");

export const FEATURES = [
  {
    title: t("sourcesIntroConnectTitle"),
    description: t("sourcesIntroConnectDescription"),
    Icon: IconUserPlus,
  },
  {
    title: t("sourcesIntroWatchTitle"),
    description: t("sourcesIntroWatchDescription"),
    Icon: IconEye,
  },
  {
    title: t("sourcesIntroFolderTitle"),
    description: t("sourcesIntroFolderDescription"),
    Icon: IconFolderOpen,
  },
  {
    title: t("sourcesIntroScheduleTitle"),
    description: t("sourcesIntroScheduleDescription"),
    Icon: IconClock,
  },
];

export const INTRO = {
  title: t("sourcesIntroTitle"),
  description: t("sourcesIntroDescription"),
};
