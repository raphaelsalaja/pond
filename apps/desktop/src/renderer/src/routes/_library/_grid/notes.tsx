import { IconNotepad } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/_grid/notes")({
  staticData: {
    nav: () => ({ kind: "notes" }),
    crumb: { label: t("sidebarDestinationNotesLabel"), icon: IconNotepad },
  },
});
