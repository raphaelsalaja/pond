import { IconWindowDownload } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/downloads")({
  staticData: {
    surface: "rail",
    railPage: "downloads",
    details: null,
    nav: () => ({ kind: "downloads" }),
    crumb: {
      label: t("sidebarDestinationDownloadsLabel"),
      icon: IconWindowDownload,
    },
  },
  component: () => null,
});
