import type { search as english } from "../en/search";
import type { AreaTranslation } from "../types";

export const search = {
  placeholder: "搜索…",
  noResultsTitle: "未找到结果",
  noResultsForTitle: "未找到“{query}”的结果",
  noSavesMatchForTitle: "没有与“{query}”匹配的收藏",
  relatedSavesDescription: "请检查拼写，或浏览下方的相关收藏。",
  filteredRelatedSavesDescription:
    "开启筛选后，没有与此搜索匹配的内容，但相关收藏显示在下方。",
  searchAndFiltersDescription: "开启筛选后，没有与此搜索匹配的内容。",
  clearSearchAndFiltersLabel: "清除搜索和筛选",
  filtersHideDescription: "你的筛选条件隐藏了 {hidden}。",
  filtersDescription: "没有与筛选条件匹配的内容。",
  clearFiltersLabel: "清除筛选",
  searchDescription: "请检查拼写，或换个词试试。",
  clearSearchLabel: "清除搜索",
  emptyDescription: "换个搜索词，或清除筛选条件。",
  searchLabel: "搜索",
  scopeAllFieldsLabel: "搜索所有字段",
  scopeNameLabel: "名称",
  scopeDescriptionLabel: "描述",
  scopeCreatorLabel: "创作者",
  scopeFolderNameLabel: "文件夹名称",
  scopeFolderDescriptionLabel: "文件夹描述",
  scopeExtensionLabel: "扩展名",
  scopeTagsLabel: "标签",
  scopeUrlLabel: "URL",
  scopeAnnotationsLabel: "批注",
  scopeNotesLabel: "笔记",
} satisfies AreaTranslation<typeof english>;
