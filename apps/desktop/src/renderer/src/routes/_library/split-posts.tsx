import { IconLayers } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute } from "@tanstack/react-router";
import { SplitPostsPage } from "@/features/library/components/split-posts";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/split-posts")({
  staticData: {
    details: null,
    nav: () => ({ kind: "splitPosts" }),
    crumb: { label: t("sidebarDestinationSplitPostsLabel"), icon: IconLayers },
  },
  component: SplitPostsPage,
});
