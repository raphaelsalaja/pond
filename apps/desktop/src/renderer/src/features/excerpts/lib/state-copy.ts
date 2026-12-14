import type { ExcerptState } from "@shared/excerpt-contracts";

/** The badge an Excerpt shows for its source. Nothing while the passage is where it was. */
export function excerptStateLabel(state: ExcerptState): string | null {
  switch (state) {
    case "intact":
      return null;
    case "changed":
      return "Source Changed";
    case "lost":
      return "Not in Source";
    case "trashed":
      return "In Trash";
    case "deleted":
      return "Source Deleted";
    case "locked":
      return "Locked";
  }
}

/** One line on what the state means and what still works. */
export function excerptStateDescription(state: ExcerptState): string | null {
  switch (state) {
    case "intact":
      return null;
    case "changed":
      return "The passage reads differently now. This is how it read when you kept it.";
    case "lost":
      return "The passage is no longer in its source. This is how it read when you kept it.";
    case "trashed":
      return "Its source is in the Trash. Restore it to open the passage.";
    case "deleted":
      return "Its source was deleted. The Excerpt keeps what it said.";
    case "locked":
      return "Its source is a locked Note. This is how the passage read when you kept it.";
  }
}

/** Whether the source can be opened from this Excerpt. */
export function canOpenSource(state: ExcerptState): boolean {
  return (
    state === "intact" ||
    state === "changed" ||
    state === "lost" ||
    state === "locked"
  );
}
