import { createFileRoute, redirect } from "@tanstack/react-router";
import { resolveExcerptRoute } from "@/features/excerpts";

/** A `pond://excerpt/<id>` link opens its source over All, with the passage shown. */
export const Route = createFileRoute("/_library/excerpt/$id")({
  beforeLoad: async ({ params }) => {
    const saveId = await resolveExcerptRoute(params.id);
    redirect({
      to: "/",
      search: saveId ? { save: saveId } : {},
      replace: true,
      throw: true,
    });
  },
});
