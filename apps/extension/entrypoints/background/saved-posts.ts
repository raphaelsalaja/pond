import { savedPostsPageResultSchema } from "@pond/schema/saved-posts";
import type { SavedPostsPageResult } from "@pond/schema/saved-posts";
import type { ToolResult } from "@/utils/messaging";
import { isUnreachable, nativeCall } from "@/utils/native";
import { isSavedPostsUrl } from "@/utils/saved-posts";
import type { SavedPostsPageInput, SavedPostsStop } from "@/utils/saved-posts";
import { UNREACHABLE_COPY } from "@/utils/unreachable";
import { announce } from "./overlay";

const SAVED_POSTS_SCRIPT = "/content-scripts/saved-posts.js";
const TITLE = "LinkedIn Saved Posts";

const REJECTED = {
  not_connected: "Add LinkedIn in Pond's Sources first, then try again.",
  other_account:
    "This browser is signed in to a different LinkedIn account than Pond.",
  storage_full:
    "Pond's storage cap is reached. Free space or raise the cap, then try again.",
} satisfies Record<
  Extract<SavedPostsPageResult, { ok: false }>["reason"],
  string
>;

const STOPPED = {
  no_list:
    "Pond couldn't find your saved posts. Reload the page and try again.",
  refused: "LinkedIn refused the list. Wait a while before trying again.",
  rate_limited: "LinkedIn asked Pond to slow down. Try again later.",
  failed: "LinkedIn didn't answer. Try again.",
} satisfies Record<Exclude<SavedPostsStop, "end" | "partial">, string>;

function countPosts(count: number): string {
  return `${count} new ${count === 1 ? "post" : "posts"}`;
}

/** Starts reading the saved list in this tab; the page reports back through the handlers below. */
export async function importSavedPosts(
  tab: Pick<chrome.tabs.Tab, "id" | "url">,
): Promise<ToolResult> {
  if (tab.id === undefined || !isSavedPostsUrl(tab.url)) {
    return { ok: false, message: "Open your LinkedIn saved posts first." };
  }
  try {
    await browser.scripting.executeScript({
      target: { tabId: tab.id },
      files: [SAVED_POSTS_SCRIPT],
    });
    return { ok: true };
  } catch {
    return { ok: false, message: "Reload this page, then try again." };
  }
}

function progress(tabId: number | undefined, id: string, added: number) {
  return announce(tabId, {
    id,
    status: "sending",
    title: TITLE,
    message: `${countPosts(added)} so far. Keep this tab open.`,
  });
}

export function startSavedPosts(
  { id }: { id: string },
  tabId: number | undefined,
): Promise<void> {
  return progress(tabId, id, 0);
}

export async function takeSavedPostsPage(
  { id, handle, start, added, reply }: SavedPostsPageInput & { id: string },
  tabId: number | undefined,
): Promise<SavedPostsPageResult | null> {
  const response = await nativeCall({
    type: "saved-posts.page",
    source: "linkedin",
    handle,
    start,
    reply,
  });
  const fail = async (message: string) => {
    await announce(tabId, {
      id,
      status: "failed",
      title: TITLE,
      message:
        added > 0 ? `${countPosts(added)} saved, then: ${message}` : message,
    });
    return null;
  };
  if (!response.ok) {
    if (response.error === "offline") {
      await announce(tabId, { id, status: "offline", title: TITLE });
      return null;
    }
    /** Pond answers `invalid` to a request it's too old to know. */
    const reason =
      response.error === "invalid" ? "incompatible" : response.error;
    return fail(
      isUnreachable(reason)
        ? UNREACHABLE_COPY[reason].description
        : "Pond couldn't read this list. Try again.",
    );
  }
  const result = savedPostsPageResultSchema.safeParse(response.data);
  if (!result.success) return fail(UNREACHABLE_COPY.incompatible.description);
  if (!result.data.ok) return fail(REJECTED[result.data.reason]);
  await progress(tabId, id, added + result.data.added);
  return result.data;
}

export function endSavedPosts(
  { id, added, stop }: { id: string; added: number; stop: SavedPostsStop },
  tabId: number | undefined,
): Promise<void> {
  if (stop === "end" || stop === "partial") {
    const more = stop === "partial" ? " Older posts weren't reached." : "";
    return announce(tabId, {
      id,
      status: added > 0 ? "saved" : "duplicate",
      title: TITLE,
      message: `${countPosts(added)}.${more}`,
    });
  }
  return announce(tabId, {
    id,
    status: "failed",
    title: TITLE,
    message:
      added > 0
        ? `${countPosts(added)} saved, then: ${STOPPED[stop]}`
        : STOPPED[stop],
  });
}
