/**
 * Where Saves land in a Folder's Custom Order: beside another Save, at either end,
 * or one place toward the start or the end from where they are.
 */
export type ArrangeTarget =
  | { id: string; place: "before" | "after" }
  | "start"
  | "end"
  | "earlier"
  | "later";
