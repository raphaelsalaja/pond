import { IconAlbum2 } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/_grid/recently-added")({
  staticData: {
    nav: () => ({ kind: "recentlyAdded" }),
    crumb: {
      label: t("sidebarDestinationRecentlyAddedLabel"),
      icon: IconAlbum2,
    },
  },
});
