import type { MessageArea } from "../types";

export const sources = {
  /** Words and actions shared across the Sources page, inspector and menus. */
  sourcesLabel: "Sources",
  sourceLabel: "Source",
  typeLabel: "Type",
  statusLabel: "Status",
  nameLabel: "Name",
  savesLabel: "Saves",
  localLabel: "Local",
  allLabel: "All",
  copyLabel: "Copy",
  openLabel: "Open",
  showLabel: "Show",
  fetchLabel: "Fetch",
  cancelLabel: "Cancel",
  retryLabel: "Retry",
  stopLabel: "Stop",
  tryAgainLabel: "Try Again",
  connectLabel: "Connect",
  reconnectLabel: "Reconnect",
  disconnectLabel: "Disconnect",
  signInLabel: "Sign In",
  signOutLabel: "Sign Out",
  signInAgainLabel: "Sign In Again",
  continueLabel: "Continue",
  watchLabel: "Watch",
  stopWatchingLabel: "Stop Watching",
  showSavedItemsLabel: "Show Saved Items",
  fetchNewSavesLabel: "Fetch New Saves",
  fetchOlderSavesLabel: "Fetch Older Saves",
  importOlderSavesLabel: "Import Older Saves",
  fetchSaveDetailsLabel: "Fetch Save Details",
  fetchOriginalMediaLabel: "Fetch Original Media",
  cancelFetchLabel: "Cancel Fetch",
  retryFetchLabel: "Retry Fetch",
  copyLastFetchErrorLabel: "Copy Last Fetch Error",
  copyConnectionIdLabel: "Copy Connection ID",
  moreSourceActionsLabel: "More Source Actions",
  newSourceLabel: "New Source",
  newWatchLabel: "New Watch",
  newFolderLabel: "New Folder",
  copyFailedMessage: "Couldn't copy. Try again.",
  connectionIdCopiedMessage: "Connection ID copied",
  fetchErrorCopiedMessage: "Fetch error copied",

  /** What a row in the Sources table is: the Type column, filter and sidebar. */
  kindAccountLabel: "Account",
  kindFolderLabel: "Folder",
  kindProfileLabel: "Profile",
  kindChannelLabel: "Channel",
  kindGroupLabel: "Group",
  kindPlaylistLabel: "Playlist",
  kindBoardLabel: "Board",
  kindClusterLabel: "Cluster",
  kindFeedLabel: "Feed",
  kindListLabel: "List",

  /** The identifier a source is reached by, copied from its menu. */
  identityUsernameLabel: "Username",
  identityFeedUrlLabel: "Feed URL",
  identityPlaylistIdLabel: "Playlist ID",
  identityListIdLabel: "List ID",
  identityBoardPathLabel: "Board Path",
  identityClusterPathLabel: "Cluster Path",
  identityChannelHandleLabel: "Channel Handle",
  identityGroupHandleLabel: "Group Handle",

  /** Status of a source, as the table, filters and sidebar show it. */
  statusActiveLabel: "Active",
  statusFetchingLabel: "Fetching",
  statusContinuesLabel: "Continues {time}",
  statusContinuesSoonLabel: "Continues Soon",
  statusFailedLabel: "Failed",
  statusPausedLabel: "Paused",
  statusOfflineLabel: "Offline",
  statusWatchingLabel: "Watching",

  /** Sync monitor states behind each source row. */
  syncSyncingStatus: "Syncing",
  syncExpiredStatus: "Expired",
  syncSyncedStatus: "Synced",
  syncReadyStatus: "Ready",
  syncConnectedStatus: "Connected",
  syncSignInAgainHint: "Sign in again",
  syncBackingOffHint: "Backing off",
  syncFailedMessage: "Sync failed. Try again.",
  syncSetUpHint: "Set up to sync",
  syncManualHint: "Manual",

  /** Source action menu and its rows in the inspector. */
  menuOpenProfileLabel: "Open {source} {kind}",
  menuOpenFailedMessage: "Couldn't open {source}. Try again.",
  menuCopyLinkLabel: "Copy {kind} Link",
  menuLinkCopiedMessage: "{kind} link copied",
  menuCopyIdentityLabel: "Copy {identity}",
  menuIdentityCopiedMessage: "{identity} copied",
  menuChooseImportLabel: "Choose What to Import",
  menuDisconnectSourceLabel: "Disconnect {source}",
  originalMediaDescription:
    "Pond deletes the media on every {source} save and downloads it again. Each save shows no media until its download finishes.",
  stopWatchingDescription: {
    one: "Pond stops checking {name} for new posts. The {amount} item already saved stay in your library.",
    other:
      "Pond stops checking {name} for new posts. The {amount} items already saved stay in your library.",
  },
  disconnectTitle: "Disconnect",
  disconnectDescription: {
    one: "Pond signs {name} out and stops its syncing. The {amount} item already saved stay in your library.",
    other:
      "Pond signs {name} out and stops its syncing. The {amount} items already saved stay in your library.",
  },
  profileLinkTitle: "{source} {kind}",
  connectionIdTitle: "Connection ID",
  savedItemsTitle: "Saved Items",
  lastFetchErrorTitle: "Last Fetch Error",
  restOfListTitle: "Rest of the List",
  cancelRestOfListLabel: "Cancel Rest of the List",
  restOfListDescription:
    "Pond continues on its own around {time} to stay within {source}'s limits.",
  restOfListRetryDescription:
    "Pond couldn't reach {source}. It tries again on its own around {time}.",
  restOfListSoonDescription:
    "Pond continues on its own once {source} is ready.",
  fetchRunningDescription: "A fetch is running now.",
  fetchNewDescription: "Checks {source} for posts saved since the last fetch.",
  fetchOlderWatchDescription:
    "Reads back through older posts instead of only the newest.",
  fetchOlderAccountDescription:
    "Walks your whole history instead of stopping early.",
  importOlderDescription:
    "Use your mymind export to import items saved before you connected.",
  importExportLabel: "Import Export",
  fetchDetailsDescription:
    "Reads text, authors, and dates again for every {source} save.",
  fetchMediaDescription:
    "Replaces the media on every {source} save with a fresh download.",
  savesStayDescription: "Saves already in your library stay.",
  mymindReconnectDescription:
    "Replace the access key. Your import start date stays the same.",
  signInAgainDescription: "Use this when {source} signs you out.",

  /** Watched folder menu and its rows in the inspector. */
  folderRevealFailedMessage:
    "Couldn't find {name}. Change the folder to keep importing.",
  deleteAfterImportTitle: "Delete After Import",
  deleteAfterImportConfirmDescription:
    "Pond moves each file in {name} to the Trash once it's in your library, including files it already imported.",
  turnOnLabel: "Turn On",
  folderStopDescription: {
    one: "Pond stops importing new files from {name}. The {amount} file already imported stay in your library.",
    other:
      "Pond stops importing new files from {name}. The {amount} files already imported stay in your library.",
  },
  folderStopWatchingLabel: "Stop Watching",
  locationTitle: "Location",
  changeLabel: "Change",
  changeFolderLabel: "Change Folder",
  deleteAfterImportOnDescription:
    "Pond moves each file to the Trash once it's in your library.",
  deleteAfterImportOffDescription:
    "Files stay in the folder after Pond imports them.",
  pauseWatchingLabel: "Pause Watching",
  resumeWatchingLabel: "Resume Watching",
  pauseWatchingDescription: "Pond stops importing new files until you resume.",
  resumeWatchingDescription: "Pond imports new files from the folder again.",
  pauseLabel: "Pause",
  resumeLabel: "Resume",
  filesStayDescription: "Files already in your library stay.",
  copyFolderPathLabel: "Copy Folder Path",
  folderPathCopiedMessage: "Folder path copied",
  folderNameFallback: "Folder",

  /** A folder added from a link: an iCloud Shared Album or a Google Drive folder. */
  newFolderFromLinkLabel: "New Folder From Link",
  folderLinkDescription:
    "Paste a link to an iCloud Shared Album or a Google Drive folder. Pond imports what's in it, then checks for new files every few minutes.",
  folderLinkAlbumDescription:
    "Paste a link to an iCloud Shared Album. Pond imports what's in it, then checks for new photos every few minutes.",
  folderLinkFieldLabel: "Link",
  folderLinkAddLabel: "Add Folder",
  folderLinkSignInHint: "Finish signing in to Google in your browser.",
  folderLinkEmptyMessage: "Paste a link first.",
  folderLinkInvalidMessage:
    "That isn't an iCloud Shared Album or Google Drive folder link.",
  folderLinkWatchedMessage: "Pond already watches that link.",
  folderLinkAlbumClosedMessage:
    "This album isn't open to anyone with the link. Change that in Photos, then try again.",
  folderLinkDriveClosedMessage:
    "The Google account you signed in with can't open this folder.",
  folderLinkNotFoundMessage:
    "Nothing was found at that link. Copy it again, then retry.",
  folderLinkUnreachableMessage:
    "Couldn't reach {service}. Check your connection, then try again.",
  folderLinkUnreadableMessage:
    "Pond couldn't read what {service} sent. Update Pond, then try again.",
  folderLinkSignInMessage: "Google sign-in didn't finish. Try again.",
  folderLinkUnavailableMessage:
    "This version of Pond can't sign in to Google yet.",
  folderSignedOutMessage:
    "Google signed Pond out. Sign in again to keep importing.",
  icloudLabel: "iCloud",
  googleDriveLabel: "Google Drive",
  kindAlbumLabel: "Album",
  albumNameFallback: "Shared Album",
  linkTitle: "Link",
  openLinkLabel: "Open Link",
  copyLinkLabel: "Copy Link",
  linkCopiedMessage: "Link copied",
  linkOpenFailedMessage: "Couldn't open the link for {name}.",
  lastCheckedLabel: "Last Checked",

  /** Why a picked folder can't be watched. */
  folderAlreadyWatchedMessage: "Pond already watches that folder.",
  folderInsideWatchedMessage: "That folder is inside one Pond already watches.",
  folderContainsWatchedMessage: "That folder holds one Pond already watches.",
  folderIsLibraryMessage: "Pond can't watch its own library folder.",

  /** Sources page: toolbar, table and toasts. */
  localFilesLabel: "Local Files",
  loadingSourcesTitle: "Loading Sources",
  hiddenSourcesCount: { one: "{amount} source", other: "{amount} sources" },
  fetchAllLabel: "Fetch All",
  fetchAllRunningMessage: "Fetching sources",
  fetchAllRunningDescription: "Checking eligible sources for new saves.",
  fetchAllBusyMessage: "Sources are already fetching",
  fetchAllBusyDescription: "Check the source rows for progress.",
  fetchAllDoneMessage: "Finished fetching sources",
  fetchAllDoneDescription: "Check a source row if it needs attention.",
  fetchAllFailedMessage: "Couldn't fetch sources",
  fetchAllFailedDescription: "Try again in a moment.",
  sourceFiltersLabel: "Source Filters",
  searchSourcesLabel: "Search Sources",
  recentSavesTitle: "Recent Saves",
  lastFetchLabel: "Last Fetch",
  selectedSourcesLabel: "Selected Sources",
  currentSourceLabel: "Current Source",
  refreshBlockedMessage: "{source} needs a sign-in",

  /** Source inspector: sidebar and pages. */
  groupImportLabel: "Import",
  groupFetchingLabel: "Fetching",
  searchSourceSettingsLabel: "Search Source Settings",
  noSettingsMatchMessage: "No settings match.",
  detailLoadingMessage: "Loading source details",
  detailUnavailableMessage: "This source is unavailable.",
  fetchingNowStatus: "Fetching now",
  notFetchedYetStatus: "Not fetched yet",
  lastFetchedStatus: "Last fetched {time}",
  nothingImportedYetStatus: "Nothing imported yet",
  lastImportedStatus: "Last imported {time}",
  importedItemsLabel: "Imported Items",
  addedLabel: "Added",
  connectedViaLabel: "Connected Via",
  folderActivityDescription:
    "Every file Pond imported from this folder, newest first.",
  filtersPageLabel: "Filters",
  filtersPageDescription: "Only what passes here reaches your library.",
  listsTitle: "Lists",
  collectionsTitle: "Collections",
  postsTitle: "Posts",
  generalPageLabel: "General",
  profilePictureTitle: "Profile Picture",
  mediaDownloadsTitle: "Image and Video Downloads",
  mediaDownloadsDescription: "Quality and formats for every {source} save.",
  openDownloadSettingsLabel: "Open {source} Download Settings",
  nicknameTitle: "Nickname",
  nicknamePlaceholder: "Add a nickname",
  nicknameDescription: "Shown instead of the handle across Pond.",
  nicknameSaveFailedMessage:
    "Couldn't save. Focus the field and press Enter to try again.",
  connectionPageLabel: "Connection",
  overviewPageLabel: "Overview",
  organizePageLabel: "Organize",
  organizePageDescription:
    "Rules that file Saves new to your library as they arrive.",
  rulesTitle: "Rules",
  newRuleLabel: "New Rule",
  schedulePageLabel: "Schedule",
  activityPageLabel: "Activity",
  activityPageDescription: "Every fetch from this source, newest first.",
  propertiesTitle: "Properties",
  downloadsTitle: "Downloads",

  /** Inspector overview. */
  onDiskLabel: "On Disk",
  last30DaysLabel: "Last 30 Days",
  successRateLabel: "Success Rate",
  lastImportLabel: "Last Import",
  neverLabel: "Never",
  showAllLabel: "Show All",
  recentSavesName: "Recent saves",
  loadingSavesMessage: "Loading saves",
  noSavesMessage: "No saves yet",

  /** Inspector schedule. */
  scheduleSaveFailedMessage: "Couldn't save the schedule. Try again.",
  scheduleDefaultLabel: "Default",
  intervalHourLabel: "Every Hour",
  intervalHoursLabel: "Every {count} Hours",
  intervalDayLabel: "Every Day",
  intervalDaysLabel: "Every {count} Days",
  intervalWeekLabel: "Every Week",
  automaticFetchingTitle: "Automatic Fetching",
  automaticOffDescription: "Automatic fetching is off in the {link}.",
  automaticOnDescription: "Turn off to fetch this source only when you ask.",
  globalScheduleLinkText: "global schedule",
  fetchIntervalTitle: "Fetch Interval",
  intervalInactiveDescription: "Inactive while the global schedule is off.",
  intervalFollowsDescription: "Follows the global schedule ({schedule}).",
  intervalOverridesDescription: "Overrides the global schedule ({schedule}).",
  intervalFollowsLinkDescription: "Follows the {link} ({schedule}).",
  intervalOverridesLinkDescription: "Overrides the {link} ({schedule}).",
  fetchNowTitle: "Fetch Now",

  /** Inspector activity. */
  scheduledFetchLabel: "Scheduled Fetch",
  noNewSavesStatus: "No new saves",
  newSavesStatus: { one: "{amount} new save", other: "{amount} new saves" },
  signedOutStatus: "Signed out",
  rateLimitedStatus: "Rate limited",
  timedOutStatus: "Timed out",
  stoppedStatus: "Stopped",
  durationUnderSecond: "under a second",
  durationSeconds: "{seconds}s",
  durationMinutes: "{minutes}m {seconds}s",
  runSummary: "{when}, took {duration}",
  copyFetchErrorLabel: "Copy Fetch Error",
  activityLoadingTitle: "Loading Activity",
  noFetchesTitle: "No Fetches Yet",
  noFetchesDescription: "Each fetch shows here with what it found.",
  importedStatus: "Imported",
  importedMovedStatus: "Imported, moved to Trash",
  noImportsTitle: "No Imports Yet",
  noImportsDescription: "Each file Pond imports from this folder shows here.",

  /** Lists a source can import, as the import filters name them. */
  listSavedLabel: "Saved",
  listLikedLabel: "Liked",
  listSubscriptionLabel: "Subscription",
  listSavedPostsLabel: "Saved Posts",
  listLikedPostsLabel: "Liked Posts",
  listSavedVideosLabel: "Saved Videos",
  listLikedVideosLabel: "Liked Videos",
  listFavoritesLabel: "Favorites",
  listUpvotedPostsLabel: "Upvoted Posts",
  listBookmarksLabel: "Bookmarks",
  listLikesLabel: "Likes",
  listSubscriptionsLabel: "Subscriptions",
  listWatchLaterLabel: "Watch Later",
  listPostsSavedDescription: "Posts you've saved on {source}.",
  listPostsLikedDescription: "Posts you've liked on {source}.",
  listPostsBookmarkedDescription: "Posts you've bookmarked on {source}.",
  listPostsUpvotedDescription: "Posts you've upvoted on {source}.",
  listVideosSavedDescription: "Videos you've saved on {source}.",
  listVideosLikedDescription: "Videos you've liked on {source}.",
  listVideosFavoritesDescription:
    "Videos you've added to Favorites on {source}.",
  listVideosWatchLaterDescription:
    "Videos you've added to Watch Later on {source}.",
  listSubscriptionsDescription:
    "New posts from publications you subscribe to, from the week you connect onward.",

  /** Import filters: what a sync brings in. */
  importEverythingNote:
    "Pond imports everything you've saved on {source}. Choosing specific lists isn't available for {source} yet.",
  importNoListMessage: "Turn on at least one list to import from this Account.",
  importNotImportedStatus: "Not imported yet",
  importNothingSyncsDescription: "Nothing syncs until you start.",
  importStartLabel: "Start Import",
  importSaveFailedMessage: "Pond couldn't save your choice. Try again.",
  addToFoldersLabel: "Add to Folders",
  aboutAddToFoldersLabel: "About Add to Folders",
  postTypesLabel: "Post Types",
  postTypesDescription: "Leave empty to import every type.",
  allTypesLabel: "All Types",
  noTypesMatchMessage: "No types match",
  dateLabel: "Date",
  removeChipLabel: "Remove {item}",
  mediaImagesLabel: "Images",
  mediaVideosLabel: "Videos",
  mediaTextPostsLabel: "Text Posts",

  /** Import filters for Pinterest boards. */
  boardsTitle: "Boards",
  boardsAllLabel: "All Pins",
  boardsPickDescription: "Pick boards to import only those.",
  boardsLoadingMessage: "Loading boards",
  boardsNotFoundMessage: "No boards found",
  boardsNoMatchMessage: "No boards match",
  boardsFolderPickHint: "Pick a board to put its saves in a matching Folder.",
  boardsFolderEachHint:
    "Each save goes in a Folder named after its board. Pond creates any Folder that's missing.",
  boardsFolderDescription: "Mirrors your {source} boards in Pond.",

  /** Import filters for collections. */
  collectionsAllLabel: "All Saved Posts",
  collectionsPickDescription: "Pick collections to import only those.",
  collectionsLoadingMessage: "Loading collections",
  collectionsNotFoundMessage: "No collections found",
  collectionsNoMatchMessage: "No collections match",
  collectionsFolderPickHint:
    "Pick a collection to put its saves in a matching Folder.",
  collectionsFolderEachHint:
    "Each save goes in a Folder named after its collection. Pond creates any Folder that's missing.",
  collectionsFolderDescription: "Mirrors your {source} collections in Pond.",

  /** Import filters for bookmark folders. */
  bookmarkFoldersTitle: "Folders",
  bookmarkFoldersAllLabel: "All Bookmarks",
  bookmarkFoldersPickDescription: "Pick folders to import only those.",
  bookmarkFoldersLoadingMessage: "Loading folders",
  bookmarkFoldersNotFoundMessage: "No folders found",
  bookmarkFoldersNoMatchMessage: "No folders match",
  bookmarkFoldersFolderPickHint:
    "Pick a bookmark folder to put its saves in a matching Folder.",
  bookmarkFoldersFolderEachHint:
    "Each save goes in a Folder named after its bookmark folder. Pond creates any Folder that's missing.",
  bookmarkFoldersFolderDescription:
    "Mirrors your {source} bookmark folders in Pond.",

  /** Import filters for playlists. */
  playlistsTitle: "Playlists",
  playlistsAllLabel: "Watch Later",
  playlistsPickDescription: "Pick playlists to import only those.",
  playlistsLoadingMessage: "Loading playlists",
  playlistsNotFoundMessage: "No playlists found",
  playlistsNoMatchMessage: "No playlists match",
  playlistsFolderPickHint:
    "Pick a playlist to put its saves in a matching Folder.",
  playlistsFolderEachHint:
    "Each save goes in a Folder named after its playlist. Pond creates any Folder that's missing.",
  playlistsFolderDescription: "Mirrors your {source} playlists in Pond.",

  /** Import filters: date limit. */
  sinceAnyLabel: "Any Time",
  sinceTodayLabel: "From Today",
  sinceMonthLabel: "Past Month",
  sinceQuarterLabel: "Past 3 Months",
  sinceHalfLabel: "Past 6 Months",
  sinceYearLabel: "Past Year",
  sinceCustomLabel: "Custom Date",
  savedSinceTitle: "Saved Since",
  savedSinceDescription: "Skips items you saved before this date.",
  savedSinceHint:
    "Dates are read a page of {size} at a time, so up to {size} older items can come in.",
  savedSinceAboutLabel: "About Saved Since",
  savedSinceDateDescription: "Used when Saved Since is Custom Date.",
  postedSinceTitle: "Posted Since",
  postedSinceDescription: "Skips older posts by publish date.",
  postedSinceHint: "Posts without a publish date are always imported.",
  postedSinceAboutLabel: "About Posted Since",
  postedSinceDateDescription: "Used when Posted Since is Custom Date.",

  /** Bluesky bookmarks sign-in. */
  blueskyDescription:
    "Bookmarks are private, so Pond reads them from bsky.app with you signed in.",
  blueskySignInFailedMessage:
    "Pond couldn't open the sign-in window. Try again.",
  blueskySignOutFailedMessage: "Pond couldn't sign out. Try again.",
  blueskyCheckingStatus: "Checking sign-in",
  blueskySignedInAsStatus: "Signed in as @{handle}",
  blueskySignedInStatus: "Signed in",
  blueskyNotSignedInStatus: "Not signed in",

  /** Connect flow. */
  connectMymindTitle: "Connect mymind",
  connectionRequestTitle: "Connection Request",
  addConnectionTitle: "Add Connection",
  connectDoneHeading: "{source} is connected",
  connectFailedHeading: "Couldn't connect {source}",
  connectSignedOutHeading: "Signed out of {source}",
  connectHeading: "Connect {source} to Pond",
  connectChooseImportMessage: "Next, choose what Pond imports.",
  connectNothingSyncsMessage: "Nothing syncs until you start the import.",
  connectSyncingMessage: "Pond is syncing your saved posts now.",
  connectNewSavesMessage: "New saves keep arriving in your library.",
  connectUnreachableMessage:
    "Pond couldn't reach {source}. Check your connection and try again.",
  connectSignInPageFailedMessage:
    "Pond couldn't open the sign-in page. Try again.",
  connectSignedOutMessage:
    "Pond's extension found a browser profile signed out of {source}.",
  connectSignedOutHint:
    "Sign in there, or add the extension to the profile you use.",
  connectSignInMessage: "Sign in to {source} in your browser.",
  connectFinishMessage: "Pond will finish the connection here.",
  connectPromisesHeading: "Pond will",
  connectKeepSessionPromise: "Keep your session on this device",
  connectReadSavedPromise: "Read your saved posts",
  connectAddSavesPromise: "Add new saves to your library",
  connectReadPublicPromise: "Read only what's public",
  connectReadLikedPromise: "Read your liked posts",
  connectAddLikesPromise: "Add new likes to your library",
  connectTermsNote:
    "You're responsible for following {source}'s terms while Pond syncs your account.",
  responsibleUseLabel: "Responsible Use",
  extensionSilentNote:
    "Pond hasn't heard from its extension yet. Open the extension in the browser you sign in with to check that it can reach Pond.",
  extensionNote:
    "Pond gets your session through its browser extension. Install it in the browser you sign in with.",
  getExtensionLabel: "Get Extension",
  openSignInPageLabel: "Open Sign-In Page",

  /** Connect flow: sources that connect by handle. */
  handleFieldLabel: "Your {source} Handle",
  handleMissingMessage: "Enter your {source} handle.",
  handleNotFoundMessage:
    "Pond couldn't find that handle. Check the spelling and try again.",
  handleDescription: "Pond reads your public likes. You don't sign in.",

  /** Connect flow: mymind access key. */
  mymindReconnectTitle: "Reconnect mymind",
  mymindConnectFailedMessage: "Pond could not connect to mymind. Try again.",
  mymindIntroDescription:
    "Pond imports items you save in mymind after you connect. To import older items, use your mymind export.",
  importMymindExportLabel: "Import mymind Export",
  mymindKeyDescription:
    "Create a read-only key in mymind, then enter its ID and secret.",
  openMymindExtensionsLabel: "Open mymind Extensions",
  keyIdLabel: "Key ID",
  keySecretLabel: "Key Secret",

  /** Watch flow. */
  watchRssTitle: "Watch an RSS Feed",
  watchOnSourceTitle: "Watch on {source}",
  watchAlreadyMessage: "You're already watching this.",
  watchNeedsAccountMessage: "Connect an account on {source} first.",
  watchBoardPrivateMessage:
    "This board isn't public. Connect a {source} account that can see it, then try again.",
  watchBoardHiddenMessage:
    "Your {source} account couldn't open this board. Check that it's signed in and follows the board's owner, then try again.",
  watchNoFeedMessage: "No RSS or Atom feed was found. Check the feed URL.",
  watchProfileNotFoundMessage:
    "Couldn't find that profile on {source}. Check the link or handle.",
  watchFailedMessage: "Couldn't start watching. Try again.",
  watchFeedUrlMessage: "Enter a feed URL that starts with http:// or https://.",
  watchLinkMismatchMessage:
    "This link isn't from {source}. Paste a {source} link or enter a handle.",
  watchHandleMessage: "Enter a handle or paste a {source} link.",
  watchFeedDescription: "Paste an RSS or Atom feed URL.",
  watchAddsPostsDescription: "Pond adds new posts to your Library.",
  watchKindsHeading: "You can watch",
  watchNeedsSessionMessage: "Watching needs your {source} account.",
  watchFieldName: "Link or handle",

  /** Watch flow: what each source can watch, with an example of each. */
  watchChannelNamePlaceholder: "Channel name or {domain} link",
  watchUsernamePlaceholder: "Username or {domain} link",
  watchHandlePlaceholder: "@handle or {domain} link",
  watchChannelPlaceholder: "@channel or {domain} link",
  watchFallbackPlaceholder: "Paste a link or enter a handle",
  watchFeedsKind: "RSS and Atom feeds",
  watchChannelsKind: "Channels",
  watchUsersKind: "Users",
  watchGroupsKind: "Groups",
  watchProfilesKind: "Profiles",
  watchClustersKind: "Clusters",
  watchAccountsKind: "Accounts",
  watchBoardsKind: "Boards",
  watchListsKind: "Lists",
  watchPlaylistsKind: "Playlists",
  watchFeedUrlExample: "Feed URL",
  watchChannelNameExample: "channel-name",
  watchUsernameExample: "username",
  watchGroupNameExample: "group-name",
  watchClusterExample: "username/cluster",
  watchBoardExample: "username/board",
  watchHandleExample: "@handle",
  watchChannelExample: "@channel",
  watchPlaylistLinkExample: "Playlist link",
  watchProfileLinkExample: "Profile link",

  /** Settings: a site's download settings. */
  downloadsImageVideoDescription:
    "Image and video downloads for Saves from {source}.",
  downloadsVideoDescription: "Video downloads for Saves from {source}.",
  downloadsImageDescription: "Image downloads for Saves from {source}.",
  useGlobalSettingsTitle: "Use Global Settings",
  useGlobalSettingsDescription: "Switching this off overrides {link}.",
  globalDownloadSettingsLinkText: "global download settings",
  downloadSitesLabel: { one: "{count} Site", other: "{count} Sites" },
  downloadVideosFailedTitle: "Couldn't Download Videos",
  downloadMissingVideosTitle: "Download Missing Videos",
  queuedLabel: "Queued",
  downloadLabel: "Download",

  /** Schedule summaries and what a custom source downloads. */
  rssFeedLabel: "RSS Feed",
  scheduleManualStatus: "Manual only",
  scheduleEveryHoursStatus: {
    one: "Every {count} hour",
    other: "Every {count} hours",
  },
  scheduleEveryDaysStatus: {
    one: "Every {count} day at {time}",
    other: "Every {count} days at {time}",
  },
  scheduleEveryWeeksStatus: {
    one: "Every {count} week at {time}",
    other: "Every {count} weeks at {time}",
  },
  scheduleEveryMonthsStatus: {
    one: "Every {count} month at {time}",
    other: "Every {count} months at {time}",
  },
  scheduleDailyStatus: "Daily at {time}",
  scheduleWeekdaysStatus: "{days} at {time}",
  scheduleDaySeparator: ", ",
  downloadUsesGlobalStatus: "Uses global settings",
  downloadCustomVideosStatus: "Custom · downloads videos",
  downloadCustomBestVideoStatus: "Custom · videos at best quality",
  downloadCustomVideoLimitStatus: "Custom · videos up to {height}p",
  downloadCustomVideosOffStatus: "Custom · videos off",
  downloadCustomImagesOnlyLimitStatus: "Custom · images only, up to {size}px",
  downloadCustomImagesOnlyFullStatus: "Custom · images only, full size",
  downloadCustomImagesLimitStatus: "Custom · images up to {size}px",
  downloadCustomImagesFullStatus: "Custom · full-size images",
  missingVideosNoneDescription: "All video saves have a video file.",
  missingVideosDescription: {
    one: "{count} video save doesn't have a video file.",
    other: "{count} video saves don't have a video file.",
  },
  queuedVideosNoneMessage: "No videos to download",
  queuedVideosMessage: {
    one: "Downloading {count} video",
    other: "Downloading {count} videos",
  },
} as const satisfies MessageArea;
