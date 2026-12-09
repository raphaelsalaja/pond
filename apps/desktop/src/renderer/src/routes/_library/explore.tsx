import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ExploreView } from "@/features/explore";

const ExploreSearchSchema = z.object({
  folder: z.string().min(1).optional().catch(undefined),
});

/** Opened from the Explore button in the Library and Folders, and from a Folder's menu. */
export const Route = createFileRoute("/_library/explore")({
  staticData: { details: null, sidebar: "rail" },
  validateSearch: ExploreSearchSchema,
  component: ExploreRoute,
});

function ExploreRoute() {
  const { folder } = Route.useSearch();
  return <ExploreView key={folder ?? "library"} folderId={folder} />;
}
