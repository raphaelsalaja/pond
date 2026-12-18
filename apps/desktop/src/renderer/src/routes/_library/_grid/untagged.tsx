import { IconTagSlash } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/_grid/untagged")({
  staticData: {
    nav: () => ({ kind: "untagged" }),
    crumb: { label: t("sidebarDestinationUntaggedLabel"), icon: IconTagSlash },
  },
});
