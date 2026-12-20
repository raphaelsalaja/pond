import type { onboarding as en } from "../en/onboarding";
import type { AreaTranslation } from "../types";

export const onboarding = {
  saveCount: { other: "저장 항목 {number}개" },

  dialogTitle: "Pond 설정",
  dialogProgressName: "설정 진행 상태",
  dialogProgressValue: "{total}단계 중 {step}단계",
  dialogBackLabel: "뒤로",
  dialogOpenExistingLabel: "기존 라이브러리 열기",
  continueLabel: "계속",

  welcomeNewTitle: "누구에게나 나만의 Pond가 필요합니다",
  welcomeExistingTitle: "다시 오신 것을 환영합니다",
  welcomeNewDescriptionMac:
    "X, Instagram, Pinterest 등에서 저장한 모든 항목을 이 Mac의 한 폴더에 모아 두세요. 무료 오픈소스이며 온전히 내 것으로 보관할 수 있습니다.",
  welcomeNewDescriptionComputer:
    "X, Instagram, Pinterest 등에서 저장한 모든 항목을 이 컴퓨터의 한 폴더에 모아 두세요. 무료 오픈소스이며 온전히 내 것으로 보관할 수 있습니다.",
  welcomeExistingDescription:
    "새로운 기능을 살펴보고 설정을 확인하세요. 완료하기 전까지는 아무것도 바뀌지 않습니다.",
  welcomeStartLabel: "시작하기",

  customizeTitle: "나만의 방식으로 맞추기",
  customizeDescriptionMac:
    "Pond가 저장 항목을 다루는 방식을 선택하세요. 모든 작업은 이 Mac에서 실행되며 나중에 설정에서 언제든 바꿀 수 있습니다.",
  customizeDescriptionComputer:
    "Pond가 저장 항목을 다루는 방식을 선택하세요. 모든 작업은 이 컴퓨터에서 실행되며 나중에 설정에서 언제든 바꿀 수 있습니다.",
  customizeSemanticSearchTitle: "의미 검색",
  customizeOcrTitle: "이미지 내 텍스트 인식",
  customizeSoundsTitle: "사운드",
  customizeLaunchAtLoginTitle: "로그인 시 실행",
  customizeTranscriptTitle: "음성 텍스트 변환",
  customizeCaptionTitle: "이미지 캡션",
  customizeSimilarTitle: "시각적 유사성",
  customizeSuggestedTagsTitle: "추천 태그",
  customizeAutoTitleTitle: "자동 제목 생성",
  customizeMenuBarTitle: "메뉴 막대 아이콘",
  customizeNotificationAreaTitle: "알림 영역 아이콘",
  customizeSoundToastText: "휴지통으로 이동됨",
  customizeClockText: "일 오전 9:41",
  customizeMenuNewLabel: "신규",
  customizeMenuImportLabel: "가져오기",
  customizeMenuSourcesLabel: "소스",

  appearanceTitle: "화면 스타일 선택",
  appearanceDescription:
    "시스템 설정을 따르거나 라이트 또는 다크 모드를 선택하세요. 각 모드마다 별도의 테마를 지정할 수 있습니다.",
  appearanceModeTitle: "모드",
  appearanceSystemLabel: "시스템",
  appearanceLightLabel: "라이트",
  appearanceDarkLabel: "다크",
  appearanceLightThemeTitle: "라이트 테마",
  appearanceLightThemeDescription: "라이트 모드에서 사용합니다.",
  appearanceDarkThemeTitle: "다크 테마",
  appearanceDarkThemeDescription: "다크 모드에서 사용합니다.",

  assistantTitle: "Fish",
  assistantDescription:
    "Fish는 라이브러리에 관한 질문에 답하고 요청에 따라 정리해 줍니다. Pond에는 대화 모델이 기본 포함되지 않으므로 이미 사용 중인 모델을 연결하세요.",
  assistantConnectWithLabel: "연결 방식",
  assistantLaterLabel: "나중에 하기",
  assistantCloudLabel: "API 키",
  assistantSubscriptionLabel: "구독",
  assistantLocalLabel: "로컬 호스트",
  assistantSetUpLaterTitle: "나중에 설정",
  assistantSetUpLaterDescription:
    "모델 없이도 Pond의 모든 기능을 사용할 수 있습니다.",
  assistantProviderTitle: "제공자",
  assistantProviderDescription: "요청이 해당 제공자로 직접 전송됩니다.",
  assistantApiKeyTitle: "API 키",
  assistantApiKeyPlaceholder: "{provider} API 키 입력",
  assistantAccountTitle: "계정",
  assistantAccountDescriptionMac: "이 Mac에 로그인되어 있습니다.",
  assistantAccountDescriptionComputer: "이 컴퓨터에 로그인되어 있습니다.",
  assistantServerTitle: "서버",
  assistantServerAppleDescription:
    "macOS에 내장되어 있으며 데이터가 Mac 밖으로 나가지 않습니다.",
  assistantServerDescription: "직접 실행하는 모델 서버입니다.",
  assistantAddressTitle: "주소",
  assistantKeyMissingMessage:
    "연결할 API 키를 입력하거나 나중에 하기를 선택하세요.",
  assistantEndpointMissingMessage: "모델 서버의 주소를 입력하세요.",
  assistantConnectFailedMessage:
    "연결할 수 없습니다. 입력 내용을 확인하고 다시 시도하세요.",

  assistantPreviewChatTitle: "바다 사진",
  assistantPreviewAsk: "지난여름에 찍은 바다 사진을 찾아서 폴더에 모아 줘",
  assistantPreviewReply:
    "7월에 저장된 바다 사진 3장을 찾았습니다. 적용하기 전에 변경 사항을 확인하세요.",
  assistantPreviewSearchingStatus: "라이브러리 검색 중",
  assistantPreviewSearchedStatus: "라이브러리 검색 완료",
  assistantPreviewSearchedDetail: "바다, 지난여름 · 저장 항목 3개",
  assistantPreviewExaminingStatus: "이미지 살펴보는 중",
  assistantPreviewExaminedStatus: "이미지 확인 완료",
  assistantPreviewExaminedDetail: "저장 항목 3개",
  assistantPreviewPreparingStatus: "검토할 변경 사항 준비 중",
  assistantPreviewPreparedStatus: "변경 사항 준비 완료",
  assistantPreviewPreparedDetail: "변경 사항 2건",
  assistantPreviewComposerPlaceholder: "저장 항목에 대해 질문하기",
  assistantPreviewAppliedTitle: "변경 사항 적용됨",
  assistantPreviewReviewTitle: "변경 사항 검토",
  assistantPreviewCreateFolderText: "폴더 만들기",
  assistantPreviewFolderName: "여름",
  assistantPreviewMoveText: "저장 항목 3개 이동",
  assistantPreviewMovedMessage: "저장 항목 3개를 여름 폴더로 이동했습니다",
  assistantPreviewUndoLabel: "실행 취소",
  assistantPreviewDiscardLabel: "취소",
  assistantPreviewApplyLabel: "적용",

  libraryNewTitle: "라이브러리 만들기",
  libraryExistingTitle: "내 라이브러리",
  libraryNewDescriptionMac:
    "원본 파일은 이 폴더 안에 일반 파일 형태로 유지됩니다. Finder에서 바로 열거나 다른 폴더처럼 백업할 수 있습니다.",
  libraryNewDescriptionWindows:
    "원본 파일은 이 폴더 안에 일반 파일 형태로 유지됩니다. 파일 탐색기에서 바로 열거나 다른 폴더처럼 백업할 수 있습니다.",
  libraryNewDescriptionOther:
    "원본 파일은 이 폴더 안에 일반 파일 형태로 유지됩니다. 파일 관리자에서 바로 열거나 다른 폴더처럼 백업할 수 있습니다.",
  libraryExistingDescription:
    "직접 옮기지 않는 한 라이브러리는 현재 위치에 그대로 유지됩니다. 이동할 때는 모든 저장 항목이 함께 옮겨집니다.",
  libraryCreateLabel: "라이브러리 만들기",
  libraryOpenLabel: "라이브러리 열기",
  libraryChooseFolderLabel: "폴더 선택",
  libraryChooseFolderName: "폴더 선택",
  libraryLocationName: "라이브러리 위치: {location}",
  libraryLocationChoiceName: "라이브러리 위치",
  libraryKeepHereLabel: "현재 위치 유지",
  libraryMoveLabel: "라이브러리 이동",
  libraryNameLabel: "라이브러리 이름",
  libraryStarLabel: "GitHub 스타 누르기",
  libraryFollowLabel: "X에서 팔로우",
  libraryCoffeeLabel: "Buy Me a Coffee",
  librarySamePathMessage: "현재 열려 있는 라이브러리와 다른 위치를 선택하세요.",
  libraryNestedPathMessage: "라이브러리 내부 폴더로는 이동할 수 없습니다.",
  libraryDestinationExistsMessage:
    "해당 폴더에 같은 이름의 라이브러리가 이미 있습니다. 다른 이름이나 위치를 선택하세요.",
  libraryNotWritableMessage:
    "Pond가 해당 폴더에 쓸 수 없습니다. 다른 위치를 선택하세요.",
  libraryMoveFailedMessage: "라이브러리를 이동할 수 없습니다. 다시 시도하세요.",
  libraryOpenInvalidMessage:
    "해당 라이브러리를 열 수 없습니다. .pond 라이브러리를 선택하세요.",
  libraryOpenFailedMessage:
    "해당 라이브러리를 열 수 없습니다. 다시 시도하세요.",
  saveChoicesFailedMessage: "선택 사항을 저장할 수 없습니다. 다시 시도하세요.",
  libraryUpdateFailedMessage:
    "라이브러리를 업데이트할 수 없습니다. 설정에서 다시 시도하세요.",

  importTitle: "저장 항목 가져오기",
  importDescriptionMac:
    "Eagle, mymind, 브라우저 또는 이 Mac의 파일에서 가져오세요. 설정을 마친 뒤에도 가져오기는 계속 진행되며 신규 메뉴에서 언제든 추가로 가져올 수 있습니다.",
  importDescriptionComputer:
    "Eagle, mymind, 브라우저 또는 이 컴퓨터의 파일에서 가져오세요. 설정을 마친 뒤에도 가져오기는 계속 진행되며 신규 메뉴에서 언제든 추가로 가져올 수 있습니다.",
  importStartLabel: "Pond 시작하기",
  importDoneLabel: "완료",
  importEagleTitle: "Eagle 라이브러리",
  importEagleDescription: "폴더, 태그, 노트, 별점이 함께 가져와집니다.",
  importMymindDescription: "카드와 함께 태그 및 노트가 가져와집니다.",
  importBookmarksTitle: "북마크",
  importBookmarksDescription:
    "브라우저에서 내보낸 HTML 파일입니다. 폴더 구조가 유지됩니다.",
  importFilesTitle: "파일",
  importFilesDescription: "이미지, 동영상, PDF 등 모든 파일입니다.",
  importDataExportTitle: "데이터 내보내기",
  importFoldersTitle: "폴더",
  importEaglePackageTitle: "Eagle 패키지",
  importPondPackageTitle: "Pond 패키지",
  importSourceName: "{source} 가져오기",
  importMoreHint: "추가 가져오기",

  demoTimeMinutes: "2분 전",
  demoTimeNow: "지금",
  demoTimeHour: "1시간 전",
  demoTimeYesterday: "어제",
  demoTimeMonday: "월요일",
  demoAllLabel: "전체",
  demoUncategorizedLabel: "미분류",
  demoRecentlyUsedLabel: "최근 사용",
  demoTagsLabel: "태그",
  demoRandomLabel: "무작위",
  demoTrashLabel: "휴지통",
  demoFoldersLabel: "폴더",
  demoHarvesterLabel: "수집기",
  demoSourcesLabel: "소스",
  demoAccountsLabel: "계정",
  demoWatchesLabel: "팔로우",
  demoDownloadsLabel: "다운로드",
  demoActiveLabel: "진행 중",
  demoWaitingLabel: "대기 중",
  demoFailedLabel: "실패",
  demoChatAsk: "바다 사진 보여 줘",
  demoChatReply: "라이브러리에서 찾은 사진입니다.",
  demoChatEmptyMessage: "라이브러리에 질문하려면 설정에서 제공자를 연결하세요.",
  demoInspectorTitleLabel: "제목",
  demoInspectorTagsLabel: "태그",
  demoNameLabel: "이름",
  demoSourceLabel: "소스",
  demoStatusLabel: "상태",
  demoProgressLabel: "진행률",
  demoDownloadingLabel: "다운로드 중",
  demoCompleteLabel: "완료",

  introCursorLabel: "나",
  introNewSourceLabel: "새 소스",

  libraryIntroTitle: "라이브러리",
  libraryIntroDescription:
    "라이브러리에는 모든 소스에서 저장한 항목이 한곳에 모입니다. 모든 데이터는 이 Mac에 보관됩니다.",
  libraryIntroImportLabel: "파일 가져오기",
  libraryIntroGridTitle: "모든 소스를 한 화면에",
  libraryIntroGridDescription:
    "연결한 계정, 팔로우, 폴더의 저장 항목이 나란히 표시됩니다.",
  libraryIntroSearchTitle: "자연어로 검색",
  libraryIntroSearchDescription:
    "이미지에 보이는 장면이나 내용을 말로 입력하면 Pond가 찾아 줍니다.",
  libraryIntroTextTitle: "이미지 내 텍스트 인식",
  libraryIntroTextDescription:
    "Pond가 이미지 속 글자를 읽고 오디오를 텍스트로 변환해 둘 다 검색할 수 있습니다.",
  libraryIntroFoldersTitle: "폴더와 스마트 폴더",
  libraryIntroFoldersDescription:
    "직접 폴더로 정리하거나 규칙을 정해 스마트 폴더가 자동으로 모으게 하세요.",
  libraryIntroQuery: "창가 옆 의자",

  sourcesIntroTitle: "소스",
  sourcesIntroDescription:
    "소스는 웹 곳곳에 저장한 항목을 라이브러리로 가져옵니다. Pond가 이 Mac에서 직접 불러옵니다.",
  sourcesIntroExtensionLabel: "확장 프로그램 받기",
  sourcesIntroConnectTitle: "계정 연결",
  sourcesIntroConnectDescription:
    "Pond 브라우저 확장 프로그램으로 로그인해 저장한 게시물을 동기화하세요.",
  sourcesIntroWatchTitle: "공개 계정 팔로우",
  sourcesIntroWatchDescription:
    "공개 프로필, 채널, 보드를 팔로우하고 새 게시물이 올라올 때마다 저장하세요.",
  sourcesIntroFolderTitle: "폴더 감시",
  sourcesIntroFolderDescription:
    "Mac의 폴더를 지정하면 그 안에 추가한 파일이 자동으로 라이브러리에 들어옵니다.",
  sourcesIntroScheduleTitle: "일정에 따라 불러오기",
  sourcesIntroScheduleDescription:
    "Pond를 열 때 또는 지정한 시간마다 모든 소스를 자동으로 확인합니다.",
  sourcesIntroAccountLabel: "계정",
  sourcesIntroWatchLabel: "팔로우",
  sourcesIntroFolderLabel: "폴더",
  sourcesIntroSyncedLabel: "동기화됨",
  sourcesIntroFetchingLabel: "불러오는 중",
  sourcesIntroNewWatchLabel: "새 팔로우",
  sourcesIntroNewFolderLabel: "새 폴더",
} as const satisfies AreaTranslation<typeof en>;
