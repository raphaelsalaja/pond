import { IconAlbum2 } from "@pond/icons";
import { messages } from "@shared/i18n";
import { createFileRoute, redirect } from "@tanstack/react-router";
import type { z } from "zod";
import { isLayoutValue } from "@/features/library/lib/view-prefs";
import { legacyIndexSearchSchema } from "@/features/search/lib/schemas";
import { pathForLibraryNav, savedViewPath } from "@/shared/lib/library-nav";

const t = messages("libraryMenus");

export const Route = createFileRoute("/_library/_grid/")({
  staticData: {
    nav: () => ({ kind: "all" }),
    crumb: { label: t("sidebarDestinationAllLabel"), icon: IconAlbum2 },
  },
  validateSearch: legacyIndexSearchSchema,
  beforeLoad: ({ search }) => redirectLegacyIndexSearch(search),
});

/** Old `/?folder=`, `/?inbox` and `/?view=` links land on the page they now live at. */
export function redirectLegacyIndexSearch(
  search: z.infer<typeof legacyIndexSearchSchema>,
): void {
  if (search.folder) {
    redirect({
      href: pathForLibraryNav({ kind: "folder", id: search.folder }),
      replace: true,
      throw: true,
    });
    return;
  }
  if (search.inbox !== undefined) {
    redirect({ href: "/inbox", replace: true, throw: true });
    return;
  }
  if (search.view && !isLayoutValue(search.view)) {
    redirect({
      href: savedViewPath(search.view),
      replace: true,
      throw: true,
    });
  }
}
