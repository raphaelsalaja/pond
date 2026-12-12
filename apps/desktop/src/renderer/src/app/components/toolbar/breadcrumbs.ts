import { IconAlbum2, IconCanvas, IconLayers, IconNodes3 } from "@pond/icons";
import type { IconComponent } from "@pond/icons/types";
import type { Folder } from "@pond/schema/db";
import { pathForLibraryNav } from "@/shared/lib/library-nav";
import type { LibraryNav } from "@/shared/lib/library-nav";
import type { RouteMeta } from "@/shared/lib/route-meta";

export interface Breadcrumb {
  label: string;
  path: string;
  icon?: IconComponent;
  nav?: LibraryNav;
}

export interface BreadcrumbLabels {
  save?: string;
  canvas?: string;
  fish?: string;
  source?: string;
  post?: string;
}

interface BreadcrumbInput {
  meta: Pick<RouteMeta, "routeId" | "nav" | "crumb" | "params" | "surface">;
  pathname: string;
  folders: ReadonlyArray<Pick<Folder, "id" | "name" | "parentId">>;
  /** Set while a Save is open over the route. */
  saveOpen?: boolean;
  labels?: BreadcrumbLabels;
  searchResultCount?: number;
}

function crumbFor(nav: LibraryNav, label: string): Breadcrumb {
  return { label, path: pathForLibraryNav(nav), nav };
}

const ALL: Breadcrumb = {
  ...crumbFor({ kind: "all" }, "All"),
  icon: IconAlbum2,
};
const SOURCES: Breadcrumb = {
  ...crumbFor({ kind: "sources" }, "Sources"),
  icon: IconNodes3,
};
const SPLIT_POSTS: Breadcrumb = {
  ...crumbFor({ kind: "splitPosts" }, "Split Posts"),
  icon: IconLayers,
};

function folderCrumbs(
  id: string,
  folders: BreadcrumbInput["folders"],
): Array<Breadcrumb> {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const ancestors: Array<Breadcrumb> = [];
  const seen = new Set<string>();
  let folder = byId.get(id);
  while (folder && !seen.has(folder.id)) {
    seen.add(folder.id);
    ancestors.unshift(crumbFor({ kind: "folder", id: folder.id }, folder.name));
    folder = folder.parentId ? byId.get(folder.parentId) : undefined;
  }
  return ancestors.length
    ? ancestors
    : [crumbFor({ kind: "folder", id }, "Folder")];
}

function navCrumbs(
  nav: LibraryNav,
  meta: BreadcrumbInput["meta"],
  input: BreadcrumbInput,
): Array<Breadcrumb> {
  const labels = input.labels ?? {};
  switch (nav.kind) {
    case "folder":
      return [ALL, ...folderCrumbs(nav.id, input.folders)];
    case "inbox": {
      const inbox = {
        ...crumbFor({ kind: "inbox" }, "Inbox"),
        icon: IconAlbum2,
      };
      return nav.snoozed ? [inbox, crumbFor(nav, "Snoozed")] : [inbox];
    }
    case "uncategorized":
      return [ALL, crumbFor(nav, "Uncategorized")];
    case "tag":
      return [ALL, crumbFor(nav, nav.name)];
    case "post":
      return [SPLIT_POSTS, crumbFor(nav, labels.post || "Post")];
    default:
      return meta.crumb
        ? [{ ...crumbFor(nav, meta.crumb.label), icon: meta.crumb.icon }]
        : [ALL];
  }
}

function routeCrumbs(input: BreadcrumbInput): Array<Breadcrumb> {
  const { meta, pathname, labels = {} } = input;
  const routeId = meta.routeId ?? "";
  if (routeId === "/_library/canvas/$id") {
    return [
      { label: labels.canvas || "Canvas", path: pathname, icon: IconCanvas },
    ];
  }
  if (routeId === "/_library/fish/$fishId") {
    return [{ label: labels.fish || "Fish", path: pathname }];
  }
  if (routeId === "/_library/sources_/$kind/$id") {
    return [SOURCES, { label: labels.source || "Source", path: pathname }];
  }
  if (meta.nav) {
    return navCrumbs(meta.nav, meta, input);
  }
  if (meta.crumb) {
    return [{ label: meta.crumb.label, path: pathname, icon: meta.crumb.icon }];
  }
  return [ALL];
}

export function buildBreadcrumbs(input: BreadcrumbInput): Array<Breadcrumb> {
  const crumbs = routeCrumbs(input);
  if (
    !input.saveOpen &&
    input.meta.surface === "grid" &&
    input.searchResultCount !== undefined
  ) {
    crumbs.push({
      label: `Search results (${input.searchResultCount})`,
      path: input.pathname,
    });
  }
  if (input.saveOpen) {
    crumbs.push({ label: input.labels?.save || "Save", path: input.pathname });
  }
  return crumbs;
}
