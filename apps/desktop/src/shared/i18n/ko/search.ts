import type { search as en } from "../en/search";
import type { AreaTranslation } from "../types";

export const search = {
  placeholder: "검색…",
  noResultsTitle: "검색 결과 없음",
  noResultsForTitle: "“{query}” 검색 결과 없음",
  noSavesMatchForTitle: "“{query}”에 일치하는 저장 항목 없음",
  relatedSavesDescription:
    "철자를 확인하거나 아래의 관련 저장 항목을 살펴보세요.",
  filteredRelatedSavesDescription:
    "현재 적용된 필터와 검색어에 일치하는 항목이 없지만, 아래에 관련 저장 항목이 있습니다.",
  searchAndFiltersDescription:
    "현재 적용된 필터와 검색어에 일치하는 항목이 없습니다.",
  clearSearchAndFiltersLabel: "검색 및 필터 지우기",
  filtersHideDescription: "현재 필터로 {hidden} 항목이 숨겨져 있습니다.",
  filtersDescription: "현재 필터와 일치하는 항목이 없습니다.",
  clearFiltersLabel: "필터 지우기",
  searchDescription: "철자를 확인하거나 다른 검색어를 입력해 보세요.",
  clearSearchLabel: "검색 지우기",
  emptyDescription: "다른 검색어를 입력하거나 필터를 지워 보세요.",
  searchLabel: "검색",
  scopeAllFieldsLabel: "모든 필드 검색",
  scopeNameLabel: "이름",
  scopeDescriptionLabel: "설명",
  scopeCreatorLabel: "작성자",
  scopeFolderNameLabel: "폴더 이름",
  scopeFolderDescriptionLabel: "폴더 설명",
  scopeExtensionLabel: "확장자",
  scopeTagsLabel: "태그",
  scopeUrlLabel: "URL",
  scopeAnnotationsLabel: "주석",
  scopeNotesLabel: "노트",
} as const satisfies AreaTranslation<typeof en>;
