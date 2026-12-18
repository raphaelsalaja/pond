import type { Source } from "@pond/schema/db";
import { messages } from "@shared/i18n";

const t = messages("sources");

interface WatchKind {
  label: string;
  example: string;
}

interface WatchTargets {
  placeholder: string;
  kinds: ReadonlyArray<WatchKind>;
}

const TARGETS = new Map<Source, WatchTargets>([
  [
    "web",
    {
      placeholder: "https://example.com/feed.xml",
      kinds: [
        { label: t("watchFeedsKind"), example: t("watchFeedUrlExample") },
      ],
    },
  ],
  [
    "arena",
    {
      placeholder: t("watchChannelNamePlaceholder", { domain: "are.na" }),
      kinds: [
        {
          label: t("watchChannelsKind"),
          example: t("watchChannelNameExample"),
        },
        { label: t("watchUsersKind"), example: t("watchUsernameExample") },
        { label: t("watchGroupsKind"), example: t("watchGroupNameExample") },
      ],
    },
  ],
  [
    "cosmos",
    {
      placeholder: t("watchUsernamePlaceholder", { domain: "cosmos.so" }),
      kinds: [
        { label: t("watchProfilesKind"), example: t("watchUsernameExample") },
        { label: t("watchClustersKind"), example: t("watchClusterExample") },
      ],
    },
  ],
  [
    "instagram",
    {
      placeholder: t("watchHandlePlaceholder", { domain: "instagram.com" }),
      kinds: [
        { label: t("watchAccountsKind"), example: t("watchHandleExample") },
      ],
    },
  ],
  [
    "pinterest",
    {
      placeholder: t("watchUsernamePlaceholder", { domain: "pinterest.com" }),
      kinds: [
        { label: t("watchProfilesKind"), example: t("watchUsernameExample") },
        { label: t("watchBoardsKind"), example: t("watchBoardExample") },
      ],
    },
  ],
  [
    "tiktok",
    {
      placeholder: t("watchHandlePlaceholder", { domain: "tiktok.com" }),
      kinds: [
        { label: t("watchAccountsKind"), example: t("watchHandleExample") },
      ],
    },
  ],
  [
    "twitter",
    {
      placeholder: t("watchHandlePlaceholder", { domain: "x.com" }),
      kinds: [
        { label: t("watchAccountsKind"), example: t("watchHandleExample") },
        { label: t("watchListsKind"), example: "x.com/i/lists/123" },
      ],
    },
  ],
  [
    "youtube",
    {
      placeholder: t("watchChannelPlaceholder", { domain: "youtube.com" }),
      kinds: [
        { label: t("watchChannelsKind"), example: t("watchChannelExample") },
        {
          label: t("watchPlaylistsKind"),
          example: t("watchPlaylistLinkExample"),
        },
      ],
    },
  ],
]);

const FALLBACK: WatchTargets = {
  placeholder: t("watchFallbackPlaceholder"),
  kinds: [
    { label: t("watchProfilesKind"), example: t("watchProfileLinkExample") },
  ],
};

export function watchTargets(source: Source): WatchTargets {
  return TARGETS.get(source) ?? FALLBACK;
}
