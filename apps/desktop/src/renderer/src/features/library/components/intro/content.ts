import { IconAlbum2, IconFolder, IconMagnifier, IconText } from "@pond/icons";
import { messages } from "@shared/i18n";

const t = messages("onboarding");

export const FEATURES = [
  {
    title: t("libraryIntroGridTitle"),
    description: t("libraryIntroGridDescription"),
    Icon: IconAlbum2,
  },
  {
    title: t("libraryIntroSearchTitle"),
    description: t("libraryIntroSearchDescription"),
    Icon: IconMagnifier,
  },
  {
    title: t("libraryIntroTextTitle"),
    description: t("libraryIntroTextDescription"),
    Icon: IconText,
  },
  {
    title: t("libraryIntroFoldersTitle"),
    description: t("libraryIntroFoldersDescription"),
    Icon: IconFolder,
  },
];

export const INTRO = {
  title: t("libraryIntroTitle"),
  description: t("libraryIntroDescription"),
};
