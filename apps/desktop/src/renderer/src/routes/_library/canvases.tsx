import { IconCanvas } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";
import { CanvasIntro } from "@/features/canvas/components/intro";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/canvases")({
  staticData: {
    details: null,
    sidebar: "rail",
    crumb: { label: t("sidebarSectionCanvasesLabel"), icon: IconCanvas },
  },
  component: CanvasIntro,
});
