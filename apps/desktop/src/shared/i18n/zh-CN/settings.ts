import type { settings as english } from "../en/settings";
import type { AreaTranslation } from "../types";

export const settings = {
  dialogLabel: "设置",
  searchLabel: "搜索设置",
  searchPlaceholder: "搜索…",

  workspaceGroupLabel: "工作区",
  harvestingGroupLabel: "采集",
  intelligenceGroupLabel: "智能",
  connectionsGroupLabel: "连接",

  generalLabel: "偏好设置",
  viewerLabel: "预览",
  canvasLabel: "画布",
  appearanceLabel: "外观",
  shortcutsLabel: "快捷键",
  libraryLabel: "资源库",
  librarySyncLabel: "同步",
  tagsLabel: "标签",
  rulesLabel: "规则",
  healthLabel: "健康状况",
  storageLabel: "存储",
  processingLabel: "处理",
  scheduleLabel: "计划",
  downloadsLabel: "下载",
  modelsLabel: "提供商",
  personalizationLabel: "个性化",
  extensionLabel: "浏览器扩展",
  localApiLabel: "本地 API",
  mcpLabel: "MCP",
  shareLinksLabel: "共享链接",
} satisfies AreaTranslation<typeof english>;
