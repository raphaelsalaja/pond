import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { SaveDetails } from "@/app/components/save-details";
import { ExploreView } from "@/features/explore";

const ExploreSearchSchema = z.object({
  folder: z.string().min(1).optional().catch(undefined),
  /** A Save to fly to and preview once the map is drawn, from Show in Explore. Not `save`, which opens its details. */
  focus: z.string().min(1).optional().catch(undefined),
});

/** Opened from Explore in the rail, Open in Explore on a Folder, and Show in Explore on a Save. */
export const Route = createFileRoute("/_library/explore")({
  staticData: { details: null, sidebar: null },
  validateSearch: ExploreSearchSchema,
  component: ExploreRoute,
});

function ExploreRoute() {
  const { folder, focus } = Route.useSearch();
  return (
    <ExploreView
      key={folder ?? "library"}
      folderId={folder}
      saveId={focus}
      details={(id) => <SaveDetails saveId={id} />}
    />
  );
}
