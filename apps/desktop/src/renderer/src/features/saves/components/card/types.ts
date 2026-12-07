export type LibraryCardView =
  | "grid"
  | "waterfall"
  | "justified"
  | "list"
  | "note";

export interface LibraryCardSlot {
  width: number;
  height: number;
  previewHeight: number;
  top: number;
  left: number;
}
