import type { RawJson } from "@pond/schema/raw";

/** Whether the post card still has to open the post this one replies to. */
export function needsReplyParentEnrichment(rawJson: RawJson | null): boolean {
  const parent = rawJson?.capture?.replyTo;
  if (!parent?.url) return false;
  if (rawJson?.capture?.extras?.replyParentUnavailable === true) return false;
  return !(
    parent.description ||
    parent.title ||
    parent.media.length > 0 ||
    parent.quoted
  );
}
