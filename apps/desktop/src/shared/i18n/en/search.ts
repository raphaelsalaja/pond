import type { MessageArea } from "../types";

/** Search results shared by the Library, Tags and Downloads. */
export const search = {
  placeholder: "Search…",
  noResultsTitle: "No Results Found",
  noResultsForTitle: "No Results for “{query}”",
  noSavesMatchForTitle: "No Saves Match “{query}”",
  relatedSavesDescription:
    "Check the spelling or browse the related Saves below.",
  filteredRelatedSavesDescription:
    "Nothing matches this search with your filters on, but related Saves are below.",
  searchAndFiltersDescription:
    "Nothing matches this search with your filters on.",
  clearSearchAndFiltersLabel: "Clear Search and Filters",
  filtersHideDescription: "Your filters hide {hidden}.",
  filtersDescription: "Nothing matches your filters.",
  clearFiltersLabel: "Clear Filters",
  searchDescription: "Check the spelling or try another word.",
  clearSearchLabel: "Clear Search",
  emptyDescription: "Try a different search or clear the filters.",
  searchLabel: "Search",
  scopeAllFieldsLabel: "Search All Fields",
  scopeNameLabel: "Name",
  scopeDescriptionLabel: "Description",
  scopeCreatorLabel: "Creator",
  scopeFolderNameLabel: "Folder Name",
  scopeFolderDescriptionLabel: "Folder Description",
  scopeExtensionLabel: "Extension",
  scopeTagsLabel: "Tags",
  scopeUrlLabel: "URL",
  scopeAnnotationsLabel: "Annotations",
  scopeNotesLabel: "Notes",
} as const satisfies MessageArea;
