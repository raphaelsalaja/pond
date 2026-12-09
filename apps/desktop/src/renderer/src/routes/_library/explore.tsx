import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ExploreView } from "@/features/explore";

const ExploreSearchSchema = z.object({
  folder: z.string().min(1).optional().catch(undefined),
});

/** Not linked from the Library yet: #1097 adds the way in. */
export const Route = createFileRoute("/_library/explore")({
  staticData: { details: null, sidebar: "rail" },
  validateSearch: ExploreSearchSchema,
  component: ExploreRoute,
});

function ExploreRoute() {
  const { folder } = Route.useSearch();
  return <ExploreView key={folder ?? "library"} folderId={folder} />;
}
