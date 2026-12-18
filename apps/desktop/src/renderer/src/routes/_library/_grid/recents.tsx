import { IconHistory } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/_grid/recents")({
  staticData: {
    nav: () => ({ kind: "recents" }),
    crumb: {
      label: t("sidebarDestinationRecentlyUsedLabel"),
      icon: IconHistory,
    },
  },
});
