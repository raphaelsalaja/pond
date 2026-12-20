import type { settingsGeneral as en } from "../en/settings-general";
import type { AreaTranslation } from "../types";

export const settingsGeneral = {
  applyFailedTitle: "설정을 적용할 수 없음",
  applyFailedDescription: "다시 시도하거나 Pond를 재시작하세요.",
  sectionTitle: "환경설정",
  sectionDescriptionMenuBar: "윈도우 동작, 메뉴 막대 및 업데이트를 설정합니다.",
  sectionDescriptionNotificationArea:
    "윈도우 동작, 알림 영역 및 업데이트를 설정합니다.",

  languageGroupTitle: "언어",
  languageTitle: "언어",
  languageDescription: "Pond 윈도우와 메뉴에 표시할 언어입니다.",
  languageSystemLabel: "시스템 기본값",

  startupGroupTitle: "시작",
  startupPageTitle: "시작 화면",
  startupPageDescription: "Pond를 실행할 때 처음 열리는 화면입니다.",
  startupLastScreenLabel: "마지막 화면",
  startupLibraryLabel: "라이브러리",
  startupSourcesLabel: "소스",
  startupTrashLabel: "휴지통",
  startupSettingsLabel: "설정",
  launchAtLoginTitle: "로그인 시 실행",
  launchAtLoginDescription: "로그인할 때 Pond를 자동으로 시작합니다.",
  launchHiddenTitle: "백그라운드에서 실행",
  launchHiddenDescription: "윈도우를 열지 않고 Pond를 시작합니다.",

  systemGroupTitle: "시스템",
  proxyTitle: "프록시",
  proxyDescription: "Pond가 네트워크에 연결하는 방식입니다.",
  proxySystemLabel: "시스템 설정",
  proxyDirectLabel: "직접 연결",
  proxyManualLabel: "수동",
  manualProxyTitle: "수동 프록시",
  hardwareAccelerationTitle: "하드웨어 가속",
  hardwareAccelerationDescription: "Pond를 재시작한 후 GPU를 사용합니다.",
  dockVisibilityTitle: "Dock 표시",
  dockVisibilityDescription: "항상 표시하거나 모든 윈도우를 닫으면 숨깁니다.",
  dockAutomaticLabel: "자동",
  dockAlwaysLabel: "항상 표시",
  markdownDefaultAppTitle: "Pond로 Markdown 파일 열기",
  markdownQuickLookTitle: "Markdown 훑어보기",

  windowGroupTitle: "윈도우",
  restorePositionTitle: "윈도우 위치 복원",
  restorePositionDescription: "마지막으로 닫은 위치에서 Pond를 다시 엽니다.",
  closeToTrayTitle: "닫아도 백그라운드 실행 유지",
  closeToTrayDescription:
    "종료하기 전까지 윈도우가 닫혀 있어도 계속 불러옵니다.",
  interfaceZoomTitle: "인터페이스 확대/축소",
  interfaceZoomDescription: "사진이나 동영상의 확대 배율은 바뀌지 않습니다.",

  sidebarTitle: "사이드바",

  tagPickerGroupTitle: "태그 선택기",
  tagLayoutTitle: "레이아웃",
  tagLayoutDescription: "저장 항목에 태그를 달 때 목록 또는 격자로 표시합니다.",
  tagLayoutListLabel: "목록",
  tagLayoutGridLabel: "격자",
  tagGridSizeTitle: "격자 크기",
  tagGridSizeDescription: "격자 레이아웃에서 태그의 밀도를 설정합니다.",
  sizeSmallLabel: "작게",
  sizeMediumLabel: "보통",
  sizeLargeLabel: "크게",
  starredTagsTitle: "즐겨찾는 태그",
  starredTagsDescription: "즐겨찾는 태그를 별도 섹션에 표시합니다.",
  recentTagsTitle: "최근 태그",
  recentTagsDescription: "최근에 사용한 태그를 표시합니다.",
  recommendedTagsTitle: "추천 태그",
  recommendedTagsDescription: "선택한 저장 항목에 맞는 로컬 추천 태그입니다.",
  tagCountsTitle: "태그 개수",
  tagCountsDescription: "각 태그가 붙은 저장 항목 수를 표시합니다.",
  keepTagPickerOpenTitle: "태그 선택기 열어 두기",
  keepTagPickerOpenDescription:
    "여러 저장 항목에 태그를 다는 동안 선택기를 열어 둡니다.",

  notificationsTitle: "알림",

  notificationAreaGroupTitle: "알림 영역",
  menuBarGroupTitle: "메뉴 막대",
  notificationAreaIconTitle: "알림 영역 아이콘",
  menuBarIconTitle: "메뉴 막대 아이콘",
  notificationAreaIconDescription: "알림 영역에 Pond를 표시합니다.",
  menuBarIconDescription: "메뉴 막대에 Pond를 표시합니다.",
  activityDotTitle: "활동 표시점",
  activityDotDescription:
    "저장 작업이 진행되는 동안 표시할 점의 크기를 설정합니다.",

  integrationsGroupTitle: "연동",
  localApiTokenTitle: "로컬 API 토큰",

  updatesGroupTitle: "업데이트",
  automaticUpdatesTitle: "자동 업데이트",
  automaticUpdatesDescription:
    "백그라운드에서 업데이트를 다운로드하고 Pond를 종료할 때 설치합니다.",
  checkForUpdatesTitle: "업데이트 확인",
  whatsNewTitle: "새로운 기능",
} as const satisfies AreaTranslation<typeof en>;
