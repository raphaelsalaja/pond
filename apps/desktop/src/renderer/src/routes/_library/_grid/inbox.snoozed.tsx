import { IconAlbum2 } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/_grid/inbox/snoozed")({
  staticData: {
    nav: () => ({ kind: "inbox", snoozed: true }),
    crumb: { label: t("sidebarDestinationInboxLabel"), icon: IconAlbum2 },
  },
});
