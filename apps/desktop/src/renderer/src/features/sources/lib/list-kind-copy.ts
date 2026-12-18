import type { ListKind, Source } from "@pond/schema/db";
import { messages } from "@shared/i18n";

const t = messages("sources");

type ListKindCopy = Partial<Record<ListKind, string>>;

const LIST_KIND_LABELS = {
  liked: t("listLikedLabel"),
  saved: t("listSavedLabel"),
  subscription: t("listSubscriptionLabel"),
} satisfies Record<ListKind, string>;

const SOURCE_LIST_KIND_LABELS = new Map<Source, ListKindCopy>([
  [
    "instagram",
    { saved: t("listSavedPostsLabel"), liked: t("listLikedPostsLabel") },
  ],
  [
    "youtube",
    { saved: t("listSavedVideosLabel"), liked: t("listLikedVideosLabel") },
  ],
  [
    "tiktok",
    { saved: t("listFavoritesLabel"), liked: t("listLikedVideosLabel") },
  ],
  [
    "reddit",
    { saved: t("listSavedPostsLabel"), liked: t("listUpvotedPostsLabel") },
  ],
  [
    "threads",
    { saved: t("listSavedPostsLabel"), liked: t("listLikedPostsLabel") },
  ],
  ["twitter", { saved: t("listBookmarksLabel"), liked: t("listLikesLabel") }],
  [
    "substack",
    {
      saved: t("listSavedPostsLabel"),
      liked: t("listLikedPostsLabel"),
      subscription: t("listSubscriptionsLabel"),
    },
  ],
  ["vimeo", { saved: t("listWatchLaterLabel"), liked: t("listLikesLabel") }],
  ["bluesky", { saved: t("listBookmarksLabel"), liked: t("listLikesLabel") }],
]);

const SOURCE_LIST_KIND_DESCRIPTIONS = new Map<Source, ListKindCopy>([
  [
    "instagram",
    {
      saved: t("listPostsSavedDescription", { source: "Instagram" }),
      liked: t("listPostsLikedDescription", { source: "Instagram" }),
    },
  ],
  [
    "youtube",
    {
      saved: t("listVideosSavedDescription", { source: "YouTube" }),
      liked: t("listVideosLikedDescription", { source: "YouTube" }),
    },
  ],
  [
    "tiktok",
    {
      saved: t("listVideosFavoritesDescription", { source: "TikTok" }),
      liked: t("listVideosLikedDescription", { source: "TikTok" }),
    },
  ],
  [
    "reddit",
    {
      saved: t("listPostsSavedDescription", { source: "Reddit" }),
      liked: t("listPostsUpvotedDescription", { source: "Reddit" }),
    },
  ],
  [
    "threads",
    {
      saved: t("listPostsSavedDescription", { source: "Threads" }),
      liked: t("listPostsLikedDescription", { source: "Threads" }),
    },
  ],
  [
    "twitter",
    {
      saved: t("listPostsBookmarkedDescription", { source: "Twitter" }),
      liked: t("listPostsLikedDescription", { source: "Twitter" }),
    },
  ],
  [
    "substack",
    {
      saved: t("listPostsSavedDescription", { source: "Substack" }),
      liked: t("listPostsLikedDescription", { source: "Substack" }),
      subscription: t("listSubscriptionsDescription"),
    },
  ],
  [
    "vimeo",
    {
      saved: t("listVideosWatchLaterDescription", { source: "Vimeo" }),
      liked: t("listVideosLikedDescription", { source: "Vimeo" }),
    },
  ],
  [
    "bluesky",
    {
      saved: t("listPostsBookmarkedDescription", { source: "Bluesky" }),
      liked: t("listPostsLikedDescription", { source: "Bluesky" }),
    },
  ],
]);

export function listKindLabel(source: Source, kind: ListKind): string {
  return SOURCE_LIST_KIND_LABELS.get(source)?.[kind] ?? LIST_KIND_LABELS[kind];
}

export function listKindDescription(
  source: Source,
  kind: ListKind,
): string | null {
  return SOURCE_LIST_KIND_DESCRIPTIONS.get(source)?.[kind] ?? null;
}
