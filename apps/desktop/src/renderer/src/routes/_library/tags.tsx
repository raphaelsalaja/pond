import { IconTag } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/tags")({
  staticData: {
    surface: "rail",
    railPage: "tags",
    details: null,
    nav: () => ({ kind: "tags" }),
    crumb: { label: t("sidebarDestinationTagsLabel"), icon: IconTag },
  },
  component: () => null,
});
