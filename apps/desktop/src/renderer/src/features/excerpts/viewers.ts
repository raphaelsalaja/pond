/**
 * What a Save's viewers need from Excerpts: the passage waiting to be shown,
 * links, and the call that keeps part of a file. Kept apart from the entry
 * so a viewer opens without the Excerpt panel and its Markdown parser.
 */
export { makeExcerptFromFile } from "./lib/make-from-file";
export { openExcerptLink } from "./lib/open";
export {
  onPendingReveal,
  pendingRevealAsset,
  takePendingNoteReveal,
  takePendingReveal,
} from "./state/reveal";
export type { PendingReveal } from "./state/reveal";
