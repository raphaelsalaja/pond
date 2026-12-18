import { IconLayers } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/_grid/split-posts/$postKey")({
  staticData: {
    nav: (params) => ({ kind: "post", key: params.postKey ?? "" }),
    crumb: { label: t("sidebarDestinationSplitPostsLabel"), icon: IconLayers },
  },
});
