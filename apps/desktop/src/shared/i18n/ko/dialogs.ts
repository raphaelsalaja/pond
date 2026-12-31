import type { dialogs as en } from "../en/dialogs";
import type { AreaTranslation } from "../types";

export const dialogs = {
  okButtonLabel: "확인",
  openButtonLabel: "열기",
  chooseButtonLabel: "선택",
  selectButtonLabel: "선택",
  importButtonLabel: "가져오기",
  exportButtonLabel: "내보내기",
  copyButtonLabel: "복사",
  moveButtonLabel: "이동",
  mergeButtonLabel: "병합",
  downloadButtonLabel: "다운로드",
  restoreButtonLabel: "복원",
  backupButtonLabel: "백업",
  attachButtonLabel: "첨부",
  quitButtonLabel: "종료",

  imagesFilterName: "이미지",
  pngImageFilterName: "PNG 이미지",
  pdfDocumentFilterName: "PDF 문서",
  subtitlesFilterName: "자막",
  bookmarksFilterName: "북마크",
  allFilesFilterName: "모든 파일",
  dataExportFilterName: "내보낸 데이터",
  applicationsFilterName: "응용 프로그램",
  zipArchiveFilterName: "ZIP 압축 파일",

  attachFilesTitle: "파일 첨부",
  exportConversationTitle: "대화 내보내기",
  conversationFileName: "대화",
  exportCanvasTitle: "캔버스 내보내기",
  exportConvertedFilesTitle: "변환된 파일 내보내기",
  exportFolderTitle: "폴더 내보내기",
  importFilesTitle: "파일 가져오기",
  importFoldersTitle: "폴더 가져오기",
  watchFolderPrompt: "감시할 폴더를 선택하세요",
  googleSignedInMessage:
    "Pond가 Google에 로그인했습니다. 이 탭을 닫아도 됩니다.",
  googleSignInStoppedMessage:
    "Google 로그인이 완료되지 않았습니다. Pond로 돌아가 다시 시도하세요.",
  openWithTitle: "다음으로 열기",

  linkedLibraryCaption: "연결된 라이브러리 열기",
  linkedLibraryMessage: "이 링크는 다른 Pond 라이브러리에 속해 있습니다.",
  linkedLibraryDetail:
    "최근 라이브러리에서 해당 라이브러리를 연 뒤 이 링크를 다시 열어 보세요. 현재 라이브러리는 변경되지 않았습니다.",

  backupLibraryTitle: "라이브러리 백업",
  backupNamePrompt: "백업 이름:",
  backupFileName: "{name} 백업 {date}",
  chooseBackupTitle: "Pond 백업 선택",
  chooseBackupButtonLabel: "백업 선택",
  restoreBackupTitle: "백업 복원",
  restoredFileName: "{name} 복원됨",

  chooseLibraryLogoTitle: "라이브러리 로고 선택",
  chooseLibraryFolderTitle: "Pond를 저장할 위치 선택",
  openExistingPondTitle: "기존 Pond 열기",
  mergeLibraryTitle: "라이브러리 병합",
  moveLibraryTitle: "라이브러리 이동",
  pondNamePrompt: "Pond 이름:",
  movedLibraryFileName: "My Pond",
  downloadSyncedLibraryTitle: "동기화된 라이브러리 다운로드",
  libraryNamePrompt: "라이브러리 이름:",
  syncedLibraryFileName: "동기화됨",
  exportDebugReportTitle: "디버그 리포트 내보내기",
  debugReportFileName: "Pond 디버그 리포트 {date}",

  exportEaglePackageTitle: "Eagle 패키지 내보내기",
  exportPondPackageTitle: "Pond 패키지 내보내기",
  packageFileName: "저장 항목",
  exportFilesTitle: "파일 내보내기",
  exportFilesAsZipTitle: "ZIP으로 파일 내보내기",
  exportLocationMessage: "내보낼 위치를 선택하세요.",
  exportAsWebpTitle: "WebP로 내보내기",
  webpLocationMessage: "WebP 이미지를 저장할 위치를 선택하세요.",
  exportSharePageTitle: "공유 페이지 내보내기",
  sharePageLocationMessage: "공유 페이지를 저장할 위치를 선택하세요.",
  importEaglePackageTitle: "Eagle 패키지 가져오기",
  importPondPackageTitle: "Pond 패키지 가져오기",
  copyToLibraryTitle: "라이브러리에 복사",

  chooseThumbnailPrompt: "썸네일을 선택하세요",
  chooseSubtitlesPrompt: "자막 파일을 선택하세요",
  chooseReplacementPrompt: "대체할 파일을 선택하세요",
  exportDotLottieTitle: "dotLottie 내보내기",
  exportCombinedImageTitle: "합친 이미지 내보내기",
  combinedImageFileName: "합친 이미지",

  chooseEagleLibraryPrompt: "Eagle 라이브러리 폴더를 선택하세요",
  chooseBookmarksPrompt:
    "북마크 내보내기 파일 또는 Chromium 북마크 파일을 선택하세요",
  chooseMymindPrompt: "mymind 내보내기 폴더를 선택하세요",
  chooseZoteroPrompt: "Zotero 데이터 디렉터리를 선택하세요",
  chooseDataExportFileOrFolderPrompt:
    "X, Instagram, TikTok, Google Takeout 또는 Reddit에서 다운로드한 .zip 파일이나 폴더를 선택하세요",
  chooseDataExportFilePrompt:
    "X, Instagram, TikTok, Google Takeout 또는 Reddit에서 다운로드한 .zip 파일을 선택하세요",

  locateLibraryTitle: "{name} 찾기",
  unreadableLibraryCaption: "라이브러리를 열 수 없음",
  chooseAnotherLibraryButtonLabel: "다른 라이브러리 선택",
  unusableLibraryMessage: "해당 라이브러리를 열 수 없습니다.",
  unusableLibraryDetail: "다른 라이브러리를 선택하세요.",
  libraryMetadataRecoveryDetail:
    "백업에서 복원하거나 다른 라이브러리를 선택하세요.",
  libraryProblemDetail: "{message} {detail}",
  missingLibraryDetail:
    "위치를 옮겼다면 직접 찾아 지정하세요. 외장 드라이브나 iCloud에 있다면 연결될 때까지 기다린 뒤 다시 시도하세요.",
  stillMissingLibraryDetail:
    "아직 찾을 수 없습니다. 라이브러리가 들어 있는 드라이브를 연결하고 다시 시도하거나 직접 위치를 지정하세요.",
  newLibraryFailedDetail:
    "새 라이브러리를 만들 수 없습니다. 대신 기존 라이브러리를 찾아 열어 보세요.",

  libraryWindowClosedMessage: "{name} 창이 닫혔습니다",
  libraryWindowClosedDetail: "폴더가 더 이상 {path}에 없습니다.",
  missingLibraryWindowCaption: "라이브러리를 찾을 수 없음",
  remoteLibraryWindowTitle: "원격 라이브러리",
  quickCaptureWindowTitle: "빠른 캡처",
  fileToWindowTitle: "빠른 분류",
  combineImagesWindowTitle: "이미지 합치기",
  blueskySignInWindowTitle: "@{handle} 계정으로 Bluesky 로그인",
  blueskySignInAsYouWindowTitle: "@you 계정으로 Bluesky 로그인",
} as const satisfies AreaTranslation<typeof en>;
