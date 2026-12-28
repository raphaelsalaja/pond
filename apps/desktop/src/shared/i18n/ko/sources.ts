import type { sources as en } from "../en/sources";
import type { AreaTranslation } from "../types";

export const sources = {
  /** Words and actions shared across the Sources page, details and menus. */
  sourcesLabel: "소스",
  sourceLabel: "소스",
  typeLabel: "유형",
  statusLabel: "상태",
  nameLabel: "이름",
  savesLabel: "저장 항목",
  localLabel: "로컬",
  allLabel: "전체",
  copyLabel: "복사",
  openLabel: "열기",
  showLabel: "보기",
  fetchLabel: "불러오기",
  cancelLabel: "취소",
  retryLabel: "다시 시도",
  stopLabel: "중지",
  tryAgainLabel: "다시 시도",
  connectLabel: "연결",
  reconnectLabel: "다시 연결",
  disconnectLabel: "연결 해제",
  signInLabel: "로그인",
  signOutLabel: "로그아웃",
  signInAgainLabel: "다시 로그인",
  continueLabel: "계속",
  watchLabel: "팔로우",
  stopWatchingLabel: "팔로우 중지",
  showSavedItemsLabel: "저장된 항목 보기",
  fetchNewSavesLabel: "새 저장 항목 불러오기",
  fetchOlderSavesLabel: "이전 저장 항목 불러오기",
  importOlderSavesLabel: "이전 저장 항목 가져오기",
  fetchSaveDetailsLabel: "세부 정보 다시 불러오기",
  fetchOriginalMediaLabel: "원본 미디어 다시 불러오기",
  cancelFetchLabel: "불러오기 취소",
  retryFetchLabel: "다시 불러오기",
  copyLastFetchErrorLabel: "마지막 불러오기 오류 복사",
  copyConnectionIdLabel: "연결 ID 복사",
  moreSourceActionsLabel: "소스 추가 동작",
  newSourceLabel: "새 소스",
  newWatchLabel: "새 팔로우",
  newFolderLabel: "새 폴더",
  copyFailedMessage: "복사할 수 없습니다. 다시 시도하세요.",
  connectionIdCopiedMessage: "연결 ID 복사됨",
  fetchErrorCopiedMessage: "불러오기 오류 복사됨",

  /** What a row in the Sources table is: the Type column, filter and sidebar. */
  kindAccountLabel: "계정",
  kindFolderLabel: "폴더",
  kindProfileLabel: "프로필",
  kindChannelLabel: "채널",
  kindGroupLabel: "그룹",
  kindPlaylistLabel: "재생목록",
  kindBoardLabel: "보드",
  kindClusterLabel: "클러스터",
  kindFeedLabel: "피드",
  kindListLabel: "목록",

  /** The identifier a source is reached by, copied from its menu. */
  identityUsernameLabel: "사용자 이름",
  identityFeedUrlLabel: "피드 URL",
  identityPlaylistIdLabel: "재생목록 ID",
  identityListIdLabel: "목록 ID",
  identityBoardPathLabel: "보드 경로",
  identityClusterPathLabel: "클러스터 경로",
  identityChannelHandleLabel: "채널 핸들",
  identityGroupHandleLabel: "그룹 핸들",

  /** Status of a source, as the table, filters and sidebar show it. */
  statusActiveLabel: "활성",
  statusFetchingLabel: "불러오는 중",
  statusContinuesLabel: "{time}에 계속",
  statusContinuesSoonLabel: "곧 계속",
  statusFailedLabel: "실패",
  statusPausedLabel: "일시 정지됨",
  statusOfflineLabel: "오프라인",
  statusWatchingLabel: "감시 중",

  /** Sync monitor states behind each source row. */
  syncSyncingStatus: "동기화 중",
  syncExpiredStatus: "만료됨",
  syncSyncedStatus: "동기화됨",
  syncReadyStatus: "준비됨",
  syncConnectedStatus: "연결됨",
  syncSignInAgainHint: "다시 로그인하세요",
  syncBackingOffHint: "재시도 대기 중",
  syncFailedMessage: "동기화에 실패했습니다. 다시 시도하세요.",
  syncSetUpHint: "동기화 설정",
  syncManualHint: "수동",

  /** Source action menu and its rows in the details pane. */
  menuOpenProfileLabel: "{source} {kind} 열기",
  menuOpenFailedMessage: "{source} 페이지를 열 수 없습니다. 다시 시도하세요.",
  menuCopyLinkLabel: "{kind} 링크 복사",
  menuLinkCopiedMessage: "{kind} 링크 복사됨",
  menuCopyIdentityLabel: "{identity} 복사",
  menuIdentityCopiedMessage: "{identity} 복사됨",
  menuChooseImportLabel: "가져올 항목 선택",
  menuDisconnectSourceLabel: "{source} 연결 해제",
  originalMediaDescription:
    "Pond가 모든 {source} 저장 항목의 미디어를 삭제하고 다시 다운로드합니다. 다운로드가 끝날 때까지 각 항목에 미디어가 표시되지 않습니다.",
  stopWatchingDescription: {
    other:
      "Pond가 {name}의 새 게시물 확인을 중지합니다. 이미 저장된 {amount}개 항목은 라이브러리에 그대로 남습니다.",
  },
  disconnectTitle: "연결 해제",
  disconnectDescription: {
    other:
      "Pond가 {name} 계정에서 로그아웃하고 동기화를 중지합니다. 이미 저장된 {amount}개 항목은 라이브러리에 그대로 남습니다.",
  },
  profileLinkTitle: "{source} {kind}",
  connectionIdTitle: "연결 ID",
  savedItemsTitle: "저장된 항목",
  lastFetchErrorTitle: "마지막 불러오기 오류",
  restOfListTitle: "목록의 나머지",
  cancelRestOfListLabel: "목록의 나머지 취소",
  restOfListDescription:
    "{source}의 제한을 넘지 않도록 {time}쯤 Pond가 자동으로 계속합니다.",
  restOfListRetryDescription:
    "Pond가 {source}에 연결하지 못했습니다. {time}쯤 자동으로 다시 시도합니다.",
  restOfListSoonDescription:
    "{source}에서 다시 읽을 수 있게 되면 Pond가 자동으로 계속합니다.",
  fetchRunningDescription: "지금 불러오기가 진행 중입니다.",
  fetchNewDescription:
    "마지막 불러오기 이후 {source}에 새로 저장된 게시물을 확인합니다.",
  fetchOlderWatchDescription:
    "최신 게시물뿐 아니라 이전 게시물까지 거슬러 올라가며 읽습니다.",
  fetchOlderAccountDescription:
    "중간에 멈추지 않고 전체 기록을 끝까지 확인합니다.",
  importOlderDescription:
    "연결하기 전에 저장한 항목을 가져오려면 mymind에서 내보낸 데이터를 사용하세요.",
  importExportLabel: "내보낸 데이터 가져오기",
  fetchDetailsDescription:
    "모든 {source} 저장 항목의 텍스트, 작성자, 날짜를 다시 읽어 옵니다.",
  fetchMediaDescription:
    "모든 {source} 저장 항목의 미디어를 새로 다운로드해 교체합니다.",
  savesStayDescription: "이미 라이브러리에 있는 저장 항목은 그대로 유지됩니다.",
  mymindReconnectDescription:
    "액세스 키를 교체합니다. 가져오기 시작 날짜는 그대로 유지됩니다.",
  signInAgainDescription: "{source}에서 로그아웃되었을 때 사용하세요.",

  /** Watched folder menu and its rows in the details pane. */
  folderRevealFailedMessage:
    "{name} 폴더를 찾을 수 없습니다. 계속 가져오려면 폴더를 변경하세요.",
  deleteAfterImportTitle: "가져온 후 삭제",
  deleteAfterImportConfirmDescription:
    "이미 가져온 파일을 포함해 {name} 폴더의 파일이 라이브러리에 들어가면 휴지통으로 이동합니다.",
  turnOnLabel: "켜기",
  folderStopDescription: {
    other:
      "Pond가 {name} 폴더에서 새 파일을 가져오지 않습니다. 이미 가져온 파일 {amount}개는 라이브러리에 그대로 남습니다.",
  },
  folderStopWatchingLabel: "감시 중지",
  locationTitle: "위치",
  changeLabel: "변경",
  changeFolderLabel: "폴더 변경",
  deleteAfterImportOnDescription:
    "파일이 라이브러리에 추가되면 Pond가 원본 파일을 휴지통으로 이동합니다.",
  deleteAfterImportOffDescription:
    "Pond가 파일을 가져온 뒤에도 원본 파일이 폴더에 그대로 남습니다.",
  pauseWatchingLabel: "감시 일시 정지",
  resumeWatchingLabel: "감시 재개",
  pauseWatchingDescription: "재개할 때까지 Pond가 새 파일을 가져오지 않습니다.",
  resumeWatchingDescription: "Pond가 이 폴더에서 새 파일을 다시 가져옵니다.",
  pauseLabel: "일시 정지",
  resumeLabel: "재개",
  filesStayDescription: "이미 라이브러리에 있는 파일은 그대로 유지됩니다.",
  copyFolderPathLabel: "폴더 경로 복사",
  folderPathCopiedMessage: "폴더 경로 복사됨",
  folderNameFallback: "폴더",

  /** A folder added from a link: an iCloud Shared Album or a Google Drive folder. */
  newFolderFromLinkLabel: "링크로 새 폴더",
  folderLinkDescription:
    "iCloud 공유 앨범 또는 Google Drive 폴더 링크를 붙여넣으세요. Pond가 안에 있는 항목을 가져온 뒤 몇 분마다 새 파일을 확인합니다.",
  folderLinkAlbumDescription:
    "iCloud 공유 앨범 링크를 붙여넣으세요. Pond가 안에 있는 항목을 가져온 뒤 몇 분마다 새 사진을 확인합니다.",
  folderLinkFieldLabel: "링크",
  folderLinkAddLabel: "폴더 추가",
  folderLinkSignInHint: "브라우저에서 Google 로그인을 완료하세요.",
  folderLinkEmptyMessage: "먼저 링크를 붙여넣으세요.",
  folderLinkInvalidMessage:
    "iCloud 공유 앨범 또는 Google Drive 폴더 링크가 아닙니다.",
  folderLinkWatchedMessage: "Pond가 이미 감시 중인 링크입니다.",
  folderLinkAlbumClosedMessage:
    "링크가 있는 모든 사람에게 열려 있지 않은 앨범입니다. 사진 앱에서 변경한 뒤 다시 시도하세요.",
  folderLinkDriveClosedMessage:
    "로그인한 Google 계정으로는 이 폴더를 열 수 없습니다.",
  folderLinkNotFoundMessage:
    "해당 링크에서 아무것도 찾지 못했습니다. 링크를 다시 복사한 뒤 시도하세요.",
  folderLinkUnreachableMessage:
    "{service}에 연결할 수 없습니다. 연결을 확인한 뒤 다시 시도하세요.",
  folderLinkUnreadableMessage:
    "{service}의 응답을 Pond가 읽지 못했습니다. Pond를 업데이트한 뒤 다시 시도하세요.",
  folderLinkSignInMessage:
    "Google 로그인이 완료되지 않았습니다. 다시 시도하세요.",
  folderLinkUnavailableMessage:
    "이 버전의 Pond는 아직 Google에 로그인할 수 없습니다.",
  folderSignedOutMessage:
    "Google에서 Pond가 로그아웃되었습니다. 계속 가져오려면 다시 로그인하세요.",
  icloudLabel: "iCloud",
  googleDriveLabel: "Google Drive",
  kindAlbumLabel: "앨범",
  albumNameFallback: "공유 앨범",
  linkTitle: "링크",
  openLinkLabel: "링크 열기",
  copyLinkLabel: "링크 복사",
  linkCopiedMessage: "링크 복사됨",
  linkOpenFailedMessage: "{name} 링크를 열 수 없습니다.",
  lastCheckedLabel: "마지막 확인",

  /** Why a picked folder can't be watched. */
  folderAlreadyWatchedMessage: "Pond가 이미 감시 중인 폴더입니다.",
  folderInsideWatchedMessage: "이미 감시 중인 폴더 안에 포함된 폴더입니다.",
  folderContainsWatchedMessage:
    "이미 감시 중인 폴더를 포함하고 있는 폴더입니다.",
  folderIsLibraryMessage: "Pond 자신의 라이브러리 폴더는 감시할 수 없습니다.",

  /** Sources page: toolbar, table and toasts. */
  localFilesLabel: "로컬 파일",
  loadingSourcesTitle: "소스 불러오는 중",
  hiddenSourcesCount: { other: "소스 {amount}개" },
  fetchAllLabel: "모두 불러오기",
  fetchAllRunningMessage: "소스 불러오는 중",
  fetchAllRunningDescription:
    "불러올 수 있는 소스에서 새 저장 항목을 확인하고 있습니다.",
  fetchAllBusyMessage: "이미 소스를 불러오는 중입니다",
  fetchAllBusyDescription: "각 소스 행에서 진행 상태를 확인하세요.",
  fetchAllDoneMessage: "소스 불러오기 완료",
  fetchAllDoneDescription: "확인이 필요한 소스 행이 있는지 살펴보세요.",
  fetchAllFailedMessage: "소스를 불러올 수 없습니다",
  fetchAllFailedDescription: "잠시 후 다시 시도하세요.",
  sourceFiltersLabel: "소스 필터",
  searchSourcesLabel: "소스 검색",
  recentSavesTitle: "최근 저장 항목",
  lastFetchLabel: "마지막 불러오기",
  selectedSourcesLabel: "선택한 소스",
  currentSourceLabel: "현재 소스",
  refreshBlockedMessage: "{source} 로그인이 필요합니다",

  /** Source details: sidebar and pages. */
  groupImportLabel: "가져오기",
  groupFetchingLabel: "불러오기",
  searchSourceSettingsLabel: "소스 설정 검색",
  noSettingsMatchMessage: "일치하는 설정이 없습니다.",
  detailLoadingMessage: "소스 세부 정보 불러오는 중",
  detailUnavailableMessage: "이 소스를 사용할 수 없습니다.",
  fetchingNowStatus: "지금 불러오는 중",
  notFetchedYetStatus: "아직 불러오지 않음",
  lastFetchedStatus: "마지막 불러오기: {time}",
  nothingImportedYetStatus: "아직 가져온 항목 없음",
  lastImportedStatus: "마지막 가져오기: {time}",
  importedItemsLabel: "가져온 항목",
  addedLabel: "추가됨",
  connectedViaLabel: "연결 방식",
  folderActivityDescription:
    "이 폴더에서 Pond가 가져온 모든 파일을 최신순으로 보여 줍니다.",
  filtersPageLabel: "필터",
  filtersPageDescription: "여기 설정을 통과한 항목만 라이브러리에 들어옵니다.",
  listsTitle: "목록",
  collectionsTitle: "컬렉션",
  postsTitle: "게시물",
  generalPageLabel: "일반",
  profilePictureTitle: "프로필 사진",
  mediaDownloadsTitle: "이미지 및 동영상 다운로드",
  mediaDownloadsDescription: "모든 {source} 저장 항목의 품질과 포맷입니다.",
  openDownloadSettingsLabel: "{source} 다운로드 설정 열기",
  nicknameTitle: "별칭",
  nicknamePlaceholder: "별칭 추가",
  nicknameDescription: "Pond 전체에서 핸들 대신 표시됩니다.",
  nicknameSaveFailedMessage:
    "저장할 수 없습니다. 입력창을 선택한 뒤 Enter 키를 눌러 다시 시도하세요.",
  connectionPageLabel: "연결",
  overviewPageLabel: "개요",
  organizePageLabel: "정리",
  organizePageDescription:
    "라이브러리에 새로 들어오는 저장 항목을 자동으로 분류하는 규칙입니다.",
  rulesTitle: "규칙",
  newRuleLabel: "새 규칙",
  schedulePageLabel: "일정",
  activityPageLabel: "활동",
  activityPageDescription:
    "이 소스에서 실행한 모든 불러오기 기록을 최신순으로 보여 줍니다.",
  propertiesTitle: "속성",
  downloadsTitle: "다운로드",

  /** Details overview. */
  onDiskLabel: "디스크 저장",
  last30DaysLabel: "최근 30일",
  successRateLabel: "성공률",
  lastImportLabel: "마지막 가져오기",
  neverLabel: "없음",
  showAllLabel: "모두 보기",
  recentSavesName: "최근 저장 항목",
  loadingSavesMessage: "저장 항목 불러오는 중",
  noSavesMessage: "아직 저장 항목이 없습니다",

  /** Details schedule. */
  scheduleSaveFailedMessage: "일정을 저장할 수 없습니다. 다시 시도하세요.",
  scheduleDefaultLabel: "기본값",
  intervalHourLabel: "매시간",
  intervalHoursLabel: "{count}시간마다",
  intervalDayLabel: "매일",
  intervalDaysLabel: "{count}일마다",
  intervalWeekLabel: "매주",
  automaticFetchingTitle: "자동 불러오기",
  automaticOffDescription: "{link}에서 자동 불러오기가 꺼져 있습니다.",
  automaticOnDescription: "끄면 직접 요청할 때만 이 소스를 불러옵니다.",
  globalScheduleLinkText: "전역 일정",
  fetchIntervalTitle: "불러오기 간격",
  intervalInactiveDescription: "전역 일정이 꺼져 있는 동안 비활성화됩니다.",
  intervalFollowsDescription: "전역 일정({schedule})을 따릅니다.",
  intervalOverridesDescription: "전역 일정({schedule})을 재정의합니다.",
  intervalFollowsLinkDescription: "{link}({schedule})을 따릅니다.",
  intervalOverridesLinkDescription: "{link}({schedule})을 재정의합니다.",
  fetchNowTitle: "지금 불러오기",

  /** Details activity. */
  scheduledFetchLabel: "예약 불러오기",
  noNewSavesStatus: "새 저장 항목 없음",
  newSavesStatus: { other: "새 저장 항목 {amount}개" },
  signedOutStatus: "로그아웃됨",
  rateLimitedStatus: "요청 한도 초과",
  timedOutStatus: "시간 초과",
  stoppedStatus: "중지됨",
  durationUnderSecond: "1초 미만",
  durationSeconds: "{seconds}초",
  durationMinutes: "{minutes}분 {seconds}초",
  runSummary: "{when}, 소요 시간 {duration}",
  copyFetchErrorLabel: "불러오기 오류 복사",
  activityLoadingTitle: "활동 불러오는 중",
  noFetchesTitle: "아직 불러오기 기록 없음",
  noFetchesDescription: "각 불러오기 기록과 찾은 항목이 여기에 표시됩니다.",
  importedStatus: "가져옴",
  importedMovedStatus: "가져옴, 휴지통으로 이동됨",
  noImportsTitle: "아직 가져오기 기록 없음",
  noImportsDescription:
    "이 폴더에서 Pond가 가져온 각 파일이 여기에 표시됩니다.",

  /** Lists a source can import, as the import filters name them. */
  listSavedLabel: "저장됨",
  listLikedLabel: "좋아요",
  listSubscriptionLabel: "구독",
  listSavedPostsLabel: "저장한 게시물",
  listLikedPostsLabel: "좋아요 표시한 게시물",
  listSavedVideosLabel: "저장한 동영상",
  listLikedVideosLabel: "좋아요 표시한 동영상",
  listFavoritesLabel: "즐겨찾기",
  listUpvotedPostsLabel: "추천한 게시물",
  listBookmarksLabel: "북마크",
  listLikesLabel: "좋아요",
  listSubscriptionsLabel: "구독",
  listWatchLaterLabel: "나중에 볼 동영상",
  listPostsSavedDescription: "{source}에서 저장한 게시물입니다.",
  listPostsLikedDescription: "{source}에서 좋아요를 누른 게시물입니다.",
  listPostsBookmarkedDescription: "{source}에서 북마크한 게시물입니다.",
  listPostsUpvotedDescription: "{source}에서 추천한 게시물입니다.",
  listVideosSavedDescription: "{source}에서 저장한 동영상입니다.",
  listVideosLikedDescription: "{source}에서 좋아요를 누른 동영상입니다.",
  listVideosFavoritesDescription:
    "{source}에서 즐겨찾기에 추가한 동영상입니다.",
  listVideosWatchLaterDescription:
    "{source}에서 나중에 볼 동영상에 추가한 동영상입니다.",
  listSubscriptionsDescription:
    "연결한 주 이후로 구독 중인 발행처에 올라오는 새 게시물입니다.",

  /** Import filters: what a sync brings in. */
  importEverythingNote:
    "Pond가 {source}에 저장한 모든 항목을 가져옵니다. {source}에서는 아직 특정 목록 선택을 지원하지 않습니다.",
  importNoListMessage: "이 계정에서 가져오려면 목록을 하나 이상 켜세요.",
  importNotImportedStatus: "아직 가져오지 않음",
  importNothingSyncsDescription:
    "가져오기를 시작하기 전까지는 동기화되지 않습니다.",
  importStartLabel: "가져오기 시작",
  importSaveFailedMessage: "선택 사항을 저장할 수 없습니다. 다시 시도하세요.",
  addToFoldersLabel: "폴더에 추가",
  aboutAddToFoldersLabel: "폴더에 추가 안내",
  postTypesLabel: "게시물 유형",
  postTypesDescription: "비워 두면 모든 유형을 가져옵니다.",
  allTypesLabel: "모든 유형",
  noTypesMatchMessage: "일치하는 유형 없음",
  dateLabel: "날짜",
  removeChipLabel: "{item} 제거",
  mediaImagesLabel: "이미지",
  mediaVideosLabel: "동영상",
  mediaTextPostsLabel: "텍스트 게시물",

  /** Import filters for Pinterest boards. */
  boardsTitle: "보드",
  boardsAllLabel: "모든 핀",
  boardsPickDescription: "선택한 보드만 가져옵니다.",
  boardsLoadingMessage: "보드 불러오는 중",
  boardsNotFoundMessage: "보드를 찾을 수 없음",
  boardsNoMatchMessage: "일치하는 보드 없음",
  boardsFolderPickHint:
    "보드를 선택하면 해당 저장 항목을 같은 이름의 폴더에 넣습니다.",
  boardsFolderEachHint:
    "각 저장 항목이 보드 이름과 같은 폴더에 들어갑니다. 폴더가 없으면 Pond가 자동으로 만듭니다.",
  boardsFolderDescription: "{source} 보드를 Pond 폴더에 그대로 반영합니다.",

  /** Import filters for collections. */
  collectionsAllLabel: "저장한 모든 게시물",
  collectionsPickDescription: "선택한 컬렉션만 가져옵니다.",
  collectionsLoadingMessage: "컬렉션 불러오는 중",
  collectionsNotFoundMessage: "컬렉션을 찾을 수 없음",
  collectionsNoMatchMessage: "일치하는 컬렉션 없음",
  collectionsFolderPickHint:
    "컬렉션을 선택하면 해당 저장 항목을 같은 이름의 폴더에 넣습니다.",
  collectionsFolderEachHint:
    "각 저장 항목이 컬렉션 이름과 같은 폴더에 들어갑니다. 폴더가 없으면 Pond가 자동으로 만듭니다.",
  collectionsFolderDescription:
    "{source} 컬렉션을 Pond 폴더에 그대로 반영합니다.",

  /** Import filters for bookmark folders. */
  bookmarkFoldersTitle: "폴더",
  bookmarkFoldersAllLabel: "모든 북마크",
  bookmarkFoldersPickDescription: "선택한 폴더만 가져옵니다.",
  bookmarkFoldersLoadingMessage: "폴더 불러오는 중",
  bookmarkFoldersNotFoundMessage: "폴더를 찾을 수 없음",
  bookmarkFoldersNoMatchMessage: "일치하는 폴더 없음",
  bookmarkFoldersFolderPickHint:
    "북마크 폴더를 선택하면 해당 저장 항목을 같은 이름의 폴더에 넣습니다.",
  bookmarkFoldersFolderEachHint:
    "각 저장 항목이 북마크 폴더 이름과 같은 폴더에 들어갑니다. 폴더가 없으면 Pond가 자동으로 만듭니다.",
  bookmarkFoldersFolderDescription:
    "{source} 북마크 폴더를 Pond 폴더에 그대로 반영합니다.",

  /** Import filters for playlists. */
  playlistsTitle: "재생목록",
  playlistsAllLabel: "나중에 볼 동영상",
  playlistsPickDescription: "선택한 재생목록만 가져옵니다.",
  playlistsLoadingMessage: "재생목록 불러오는 중",
  playlistsNotFoundMessage: "재생목록을 찾을 수 없음",
  playlistsNoMatchMessage: "일치하는 재생목록 없음",
  playlistsFolderPickHint:
    "재생목록을 선택하면 해당 저장 항목을 같은 이름의 폴더에 넣습니다.",
  playlistsFolderEachHint:
    "각 저장 항목이 재생목록 이름과 같은 폴더에 들어갑니다. 폴더가 없으면 Pond가 자동으로 만듭니다.",
  playlistsFolderDescription:
    "{source} 재생목록을 Pond 폴더에 그대로 반영합니다.",

  /** Import filters: date limit. */
  sinceAnyLabel: "전체 기간",
  sinceTodayLabel: "오늘부터",
  sinceMonthLabel: "최근 1개월",
  sinceQuarterLabel: "최근 3개월",
  sinceHalfLabel: "최근 6개월",
  sinceYearLabel: "최근 1년",
  sinceCustomLabel: "직접 지정",
  savedSinceTitle: "저장 기준일",
  savedSinceDescription: "이 날짜 이전에 저장한 항목은 건너뜁니다.",
  savedSinceHint:
    "날짜를 한 번에 {size}개씩 읽어 오므로 그보다 이전 항목이 최대 {size}개까지 함께 들어올 수 있습니다.",
  savedSinceAboutLabel: "저장 기준일 안내",
  savedSinceDateDescription: "저장 기준일이 직접 지정일 때 사용됩니다.",
  postedSinceTitle: "게시 기준일",
  postedSinceDescription: "게시일 기준으로 이전 게시물은 건너뜁니다.",
  postedSinceHint: "게시일이 없는 게시물은 항상 가져옵니다.",
  postedSinceAboutLabel: "게시 기준일 안내",
  postedSinceDateDescription: "게시 기준일이 직접 지정일 때 사용됩니다.",

  /** Bluesky bookmarks sign-in. */
  blueskyDescription:
    "북마크는 비공개이므로 로그인된 상태로 bsky.app에서 읽어 옵니다.",
  blueskySignInFailedMessage: "로그인 창을 열 수 없습니다. 다시 시도하세요.",
  blueskySignOutFailedMessage: "로그아웃할 수 없습니다. 다시 시도하세요.",
  blueskyCheckingStatus: "로그인 상태 확인 중",
  blueskySignedInAsStatus: "@{handle} 계정으로 로그인됨",
  blueskySignedInStatus: "로그인됨",
  blueskyNotSignedInStatus: "로그인되지 않음",

  /** Connect flow. */
  connectMymindTitle: "mymind 연결",
  connectionRequestTitle: "연결 요청",
  addConnectionTitle: "연결 추가",
  connectDoneHeading: "{source} 연결 완료",
  connectFailedHeading: "{source}에 연결할 수 없음",
  connectSignedOutHeading: "{source}에서 로그아웃됨",
  connectHeading: "Pond에 {source} 연결",
  connectChooseImportMessage: "다음 단계에서 Pond가 가져올 항목을 선택하세요.",
  connectNothingSyncsMessage:
    "가져오기를 시작하기 전까지는 동기화되지 않습니다.",
  connectSyncingMessage: "Pond가 지금 저장된 게시물을 동기화하고 있습니다.",
  connectNewSavesMessage: "새 저장 항목이 라이브러리에 계속 추가됩니다.",
  connectUnreachableMessage:
    "Pond가 {source}에 접속할 수 없습니다. 네트워크 연결을 확인하고 다시 시도하세요.",
  connectSignInPageFailedMessage:
    "로그인 페이지를 열 수 없습니다. 다시 시도하세요.",
  connectSignedOutMessage:
    "Pond 확장 프로그램이 {source}에서 로그아웃된 브라우저 프로필을 찾았습니다.",
  connectSignedOutHint:
    "해당 프로필에서 로그인하거나, 사용 중인 프로필에 확장 프로그램을 추가하세요.",
  connectSignInMessage: "브라우저에서 {source}에 로그인하세요.",
  connectFinishMessage: "Pond가 여기에서 연결을 마무리합니다.",
  connectPromisesHeading: "Pond 동작 안내",
  connectKeepSessionPromise: "세션을 이 기기에만 보관",
  connectReadSavedPromise: "저장한 게시물 읽기",
  connectAddSavesPromise: "새 저장 항목을 라이브러리에 추가",
  connectReadPublicPromise: "공개된 내용만 읽기",
  connectReadLikedPromise: "좋아요 표시한 게시물 읽기",
  connectAddLikesPromise: "새 좋아요 항목을 라이브러리에 추가",
  connectTermsNote:
    "Pond가 계정을 동기화하는 동안 {source} 이용약관을 준수할 책임은 사용자에게 있습니다.",
  responsibleUseLabel: "책임 있는 사용",
  extensionSilentNote:
    "Pond가 아직 확장 프로그램에서 응답을 받지 못했습니다. 로그인에 사용하는 브라우저에서 확장 프로그램을 열어 Pond와 연결되는지 확인하세요.",
  extensionNote:
    "Pond는 브라우저 확장 프로그램을 통해 세션을 가져옵니다. 로그인에 사용하는 브라우저에 확장 프로그램을 설치하세요.",
  getExtensionLabel: "확장 프로그램 받기",
  openSignInPageLabel: "로그인 페이지 열기",

  /** Connect flow: sources that connect by handle. */
  handleFieldLabel: "{source} 핸들",
  handleMissingMessage: "{source} 핸들을 입력하세요.",
  handleNotFoundMessage:
    "해당 핸들을 찾을 수 없습니다. 철자를 확인하고 다시 시도하세요.",
  handleDescription:
    "Pond가 공개된 좋아요 항목을 읽어 옵니다. 별도 로그인이 필요하지 않습니다.",

  /** Connect flow: mymind access key. */
  mymindReconnectTitle: "mymind 다시 연결",
  mymindConnectFailedMessage: "mymind에 연결할 수 없습니다. 다시 시도하세요.",
  mymindIntroDescription:
    "연결한 이후 mymind에 저장하는 항목을 Pond가 가져옵니다. 이전 항목을 가져오려면 mymind에서 내보낸 데이터를 사용하세요.",
  importMymindExportLabel: "mymind에서 내보낸 데이터 가져오기",
  mymindKeyDescription:
    "mymind에서 읽기 전용 키를 만든 뒤 ID와 시크릿을 입력하세요.",
  openMymindExtensionsLabel: "mymind 확장 설정 열기",
  keyIdLabel: "키 ID",
  keySecretLabel: "키 시크릿",

  /** Watch flow. */
  watchRssTitle: "RSS 피드 팔로우",
  watchOnSourceTitle: "{source}에서 팔로우",
  watchAlreadyMessage: "이미 팔로우 중인 항목입니다.",
  watchNeedsAccountMessage: "먼저 {source} 계정을 연결하세요.",
  watchBoardPrivateMessage:
    "비공개 보드입니다. 이 보드를 볼 수 있는 {source} 계정을 연결한 뒤 다시 시도하세요.",
  watchBoardHiddenMessage:
    "연결된 {source} 계정으로 이 보드를 열 수 없습니다. 로그인 상태와 보드 소유자 팔로우 여부를 확인한 뒤 다시 시도하세요.",
  watchNoFeedMessage:
    "RSS 또는 Atom 피드를 찾을 수 없습니다. 피드 URL을 확인하세요.",
  watchProfileNotFoundMessage:
    "{source}에서 해당 프로필을 찾을 수 없습니다. 링크나 핸들을 확인하세요.",
  watchFailedMessage: "팔로우를 시작할 수 없습니다. 다시 시도하세요.",
  watchFeedUrlMessage:
    "http:// 또는 https://로 시작하는 피드 URL을 입력하세요.",
  watchLinkMismatchMessage:
    "{source} 링크가 아닙니다. {source} 링크를 붙여넣거나 핸들을 입력하세요.",
  watchHandleMessage: "핸들을 입력하거나 {source} 링크를 붙여넣으세요.",
  watchFeedDescription: "RSS 또는 Atom 피드 URL을 붙여넣으세요.",
  watchAddsPostsDescription: "Pond가 새 게시물을 라이브러리에 추가합니다.",
  watchKindsHeading: "팔로우 가능 대상",
  watchNeedsSessionMessage: "팔로우하려면 {source} 계정이 필요합니다.",
  watchFieldName: "링크 또는 핸들",

  /** Watch flow: what each source can watch, with an example of each. */
  watchChannelNamePlaceholder: "채널 이름 또는 {domain} 링크",
  watchUsernamePlaceholder: "사용자 이름 또는 {domain} 링크",
  watchHandlePlaceholder: "@핸들 또는 {domain} 링크",
  watchChannelPlaceholder: "@채널 또는 {domain} 링크",
  watchFallbackPlaceholder: "링크 붙여넣기 또는 핸들 입력",
  watchFeedsKind: "RSS 및 Atom 피드",
  watchChannelsKind: "채널",
  watchUsersKind: "사용자",
  watchGroupsKind: "그룹",
  watchProfilesKind: "프로필",
  watchClustersKind: "클러스터",
  watchAccountsKind: "계정",
  watchBoardsKind: "보드",
  watchListsKind: "목록",
  watchPlaylistsKind: "재생목록",
  watchFeedUrlExample: "피드 URL",
  watchChannelNameExample: "channel-name",
  watchUsernameExample: "username",
  watchGroupNameExample: "group-name",
  watchClusterExample: "username/cluster",
  watchBoardExample: "username/board",
  watchHandleExample: "@handle",
  watchChannelExample: "@channel",
  watchPlaylistLinkExample: "재생목록 링크",
  watchProfileLinkExample: "프로필 링크",

  /** Settings: a site's download settings. */
  downloadsImageVideoDescription:
    "{source} 저장 항목의 이미지 및 동영상 다운로드 설정입니다.",
  downloadsVideoDescription: "{source} 저장 항목의 동영상 다운로드 설정입니다.",
  downloadsImageDescription: "{source} 저장 항목의 이미지 다운로드 설정입니다.",
  useGlobalSettingsTitle: "전역 설정 사용",
  useGlobalSettingsDescription: "끄면 {link}을 재정의합니다.",
  globalDownloadSettingsLinkText: "전역 다운로드 설정",
  downloadSitesLabel: { other: "사이트 {count}개" },
  downloadVideosFailedTitle: "동영상을 다운로드할 수 없음",
  downloadMissingVideosTitle: "누락된 동영상 다운로드",
  queuedLabel: "대기 중",
  downloadLabel: "다운로드",

  /** Schedule summaries and what a custom source downloads. */
  rssFeedLabel: "RSS 피드",
  scheduleManualStatus: "수동만 사용",
  scheduleEveryHoursStatus: { other: "{count}시간마다" },
  scheduleEveryDaysStatus: { other: "{count}일마다 {time}" },
  scheduleEveryWeeksStatus: { other: "{count}주마다 {time}" },
  scheduleEveryMonthsStatus: { other: "{count}개월마다 {time}" },
  scheduleDailyStatus: "매일 {time}",
  scheduleWeekdaysStatus: "{days} {time}",
  scheduleDaySeparator: ", ",
  downloadUsesGlobalStatus: "전역 설정 사용",
  downloadCustomVideosStatus: "사용자 지정 · 동영상 다운로드",
  downloadCustomBestVideoStatus: "사용자 지정 · 최고 화질 동영상",
  downloadCustomVideoLimitStatus: "사용자 지정 · 최대 {height}p 동영상",
  downloadCustomVideosOffStatus: "사용자 지정 · 동영상 끔",
  downloadCustomImagesOnlyLimitStatus: "사용자 지정 · 이미지만, 최대 {size}px",
  downloadCustomImagesOnlyFullStatus: "사용자 지정 · 이미지만, 원본 크기",
  downloadCustomImagesLimitStatus: "사용자 지정 · 최대 {size}px 이미지",
  downloadCustomImagesFullStatus: "사용자 지정 · 원본 크기 이미지",
  missingVideosNoneDescription:
    "모든 동영상 저장 항목에 동영상 파일이 있습니다.",
  missingVideosDescription: {
    other: "동영상 저장 항목 {count}개에 동영상 파일이 없습니다.",
  },
  queuedVideosNoneMessage: "다운로드할 동영상이 없습니다",
  queuedVideosMessage: { other: "동영상 {count}개 다운로드 중" },
} as const satisfies AreaTranslation<typeof en>;
