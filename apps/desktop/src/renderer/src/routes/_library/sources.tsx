import { IconNodes3 } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/sources")({
  staticData: {
    surface: "rail",
    railPage: "sources",
    details: null,
    nav: () => ({ kind: "sources" }),
    crumb: { label: t("sidebarDestinationSourcesLabel"), icon: IconNodes3 },
  },
  component: () => null,
});
