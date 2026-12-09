import type { InboxState } from "@pond/schema/inbox";

export type LibraryNav =
  | { kind: "inbox"; snoozed?: boolean }
  | { kind: "all" }
  | { kind: "recentlyAdded" }
  | { kind: "recents" }
  | { kind: "random" }
  | { kind: "uncategorized" }
  | { kind: "folder"; id: string }
  | { kind: "tag"; name: string }
  | { kind: "trash" }
  | { kind: "downloads" }
  | { kind: "sources" }
  | { kind: "tags" }
  | { kind: "untagged" }
  | { kind: "notes" }
  | { kind: "splitPosts" }
  | { kind: "post"; key: string };

/** Which of the Library's shared sort and view controls can change what a destination shows. */
export interface DestinationControls {
  /** Filter and View Options in the header. */
  chrome: boolean;
  /** Sort By reaches the query. False where the destination fixes its own order. */
  sort: boolean;
  /** Show Subfolder Contents reaches the query. Only a folder has subfolders. */
  subfolders: boolean;
}

const EDITABLE: DestinationControls = {
  chrome: true,
  sort: true,
  subfolders: false,
};
const FIXED_ORDER: DestinationControls = { ...EDITABLE, sort: false };
const NOT_A_GRID: DestinationControls = {
  chrome: false,
  sort: false,
  subfolders: false,
};

const DESTINATION_CONTROLS: Record<LibraryNav["kind"], DestinationControls> = {
  inbox: NOT_A_GRID,
  all: EDITABLE,
  recentlyAdded: FIXED_ORDER,
  recents: FIXED_ORDER,
  random: FIXED_ORDER,
  uncategorized: EDITABLE,
  folder: { ...EDITABLE, subfolders: true },
  tag: EDITABLE,
  trash: FIXED_ORDER,
  downloads: NOT_A_GRID,
  sources: NOT_A_GRID,
  tags: NOT_A_GRID,
  untagged: EDITABLE,
  notes: EDITABLE,
  splitPosts: NOT_A_GRID,
  post: FIXED_ORDER,
};

/** Outside the Library (Settings, a Canvas) no destination limits the controls. */
const ANYWHERE: DestinationControls = {
  chrome: true,
  sort: true,
  subfolders: true,
};

/**
 * The controls a destination supports.
 * @remarks The view store refuses writes a destination can't show, so a hidden control can't change another destination's view.
 */
export function destinationControls(
  nav: LibraryNav | null,
): DestinationControls {
  return nav ? DESTINATION_CONTROLS[nav.kind] : ANYWHERE;
}

export function pathForLibraryNav(nav: LibraryNav): string {
  switch (nav.kind) {
    case "inbox":
      return nav.snoozed ? "/inbox/snoozed" : "/inbox";
    case "all":
      return "/";
    case "recentlyAdded":
      return "/recently-added";
    case "recents":
      return "/recents";
    case "random":
      return "/random";
    case "uncategorized":
      return "/uncategorized";
    case "folder":
      return `/folders/${encodeURIComponent(nav.id)}`;
    case "tag":
      return `/tags/${encodeURIComponent(nav.name)}`;
    case "trash":
      return "/trash";
    case "downloads":
      return "/downloads";
    case "sources":
      return "/sources";
    case "tags":
      return "/tags";
    case "untagged":
      return "/untagged";
    case "notes":
      return "/notes";
    case "splitPosts":
      return "/split-posts";
    case "post":
      return `/split-posts/${encodeURIComponent(nav.key)}`;
  }
}

export function savedViewPath(viewId: string): string {
  return `/views/${encodeURIComponent(viewId)}`;
}

/** The Inbox lists the Saves waiting for review, or the snoozed ones on their own. */
export function inboxScope(
  nav: Extract<LibraryNav, { kind: "inbox" }>,
): Exclude<InboxState, "processed"> {
  return nav.snoozed ? "snoozed" : "review";
}
