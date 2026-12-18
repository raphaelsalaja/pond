/** Opening Saves and selection state without Save UI, for the Harvester window's Downloads views. */
export {
  closeSave,
  followDeparture,
  openSave,
  openSaveId,
  stepSave,
  useOpenSaveId,
} from "./lib/save-nav";
export { reviewDuplicates } from "./lib/library-links";
export { spatialNeighbor } from "./lib/spatial-navigation";
export { noteDock, useDockedNoteId, useNoteDockWidth } from "./state/note-dock";
export {
  resultNavigation,
  useLoadedResults,
  useResultTotal,
} from "./state/result-navigation";
export {
  saveSplit,
  useSaveSplitLayout,
  useSaveSplitWidth,
} from "./state/save-split";
export {
  primarySelection,
  selection,
  useSelectedIds,
  useSelectionCursor,
  useSelectionGroup,
  useSelectionSize,
} from "./state/selection";
