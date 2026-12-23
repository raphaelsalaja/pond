import type { ListKind, MediaType } from "@pond/schema/db";
import type { Capture } from "@pond/schema/raw";

export interface ListHarvestArgs {
  knownIds: Array<string>;
  earlyStop?: boolean;
  /** Page cursor an unfinished backfill stopped at. */
  resumeCursor?: string;
  /** Lists a walk that covers saved and liked items reads; omitted reads both. */
  listKinds?: Array<ListKind>;
  /** A newest-first walk stops at the first item saved before this instant. */
  savedSince?: string;
}

export interface ListEntry {
  sourceId: string;
  url: string;
  savedAt?: string;
  title?: string;
  description?: string;
  author?: string;
  mediaUrl?: string;
  mediaUrls?: Array<{ url: string; type?: MediaType; poster?: string }>;
  mediaType?: MediaType;
  listKinds?: Array<ListKind>;
  /** Import collections the entry was found in, so sync can file it into matching Folders. */
  collectionIds?: Array<string>;
  /** Set only when the list returned everything a single-post harvest reads, so the Save needs no request of its own. */
  capture?: Capture;
}

/** Where a list read was turned away, and by what. Holds nothing that identifies the Account, so it can go in the log. */
export interface ListFailure {
  stage: "page_load" | "page_read" | "list_request";
  /** "refused" is a page that opened signed in whose list request was turned down; "held" is Pond's own sign-in stop. */
  cause: "sign_in" | "checkpoint" | "refused" | "held";
  /** HTTP status, when a list request was answered. */
  status?: number;
}

export type ListHarvestResult =
  | {
      ok: true;
      entries: Array<ListEntry>;
      reachedEnd: boolean;
      seen?: number;
      resumeCursor?: string;
      /** The walk read every item, so a known item missing from it has left the list. */
      complete?: boolean;
      /** The list was turned away partway, so `entries` holds only what could still be read. */
      failure?: ListFailure;
      /** A rate limit stopped a walk over several collections before it reached them all. */
      limited?: boolean;
    }
  | {
      ok: false;
      reason:
        | "auth_required"
        | "no_match"
        | "timeout"
        | "unknown"
        | "rate_limited"
        | "page_error";
      retryAfterSec?: number;
      error?: string;
      failure?: ListFailure;
    };
