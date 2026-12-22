import type { settings as en } from "../en/settings";
import type { AreaTranslation } from "../types";

export const settings = {
  dialogLabel: "설정",
  searchLabel: "설정 검색",
  searchPlaceholder: "검색…",

  workspaceGroupLabel: "작업 공간",
  harvestingGroupLabel: "수집",
  intelligenceGroupLabel: "인텔리전스",
  connectionsGroupLabel: "연결",

  generalLabel: "환경설정",
  viewerLabel: "미리보기",
  canvasLabel: "캔버스",
  appearanceLabel: "화면 모드",
  shortcutsLabel: "단축키",
  libraryLabel: "라이브러리",
  librarySyncLabel: "동기화",
  tagsLabel: "태그",
  rulesLabel: "규칙",
  healthLabel: "상태 점검",
  storageLabel: "저장 공간",
  processingLabel: "처리",
  scheduleLabel: "일정",
  downloadsLabel: "다운로드",
  modelsLabel: "제공자",
  personalizationLabel: "개인화",
  extensionLabel: "확장 프로그램",
  localApiLabel: "로컬 API",
  mcpLabel: "MCP",
  shareLinksLabel: "공유 링크",
} as const satisfies AreaTranslation<typeof en>;
