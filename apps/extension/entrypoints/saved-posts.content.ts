import { sendMessage } from "@/utils/messaging";
import { walkSavedPosts } from "@/utils/saved-posts";

declare global {
  /** Set while an import runs, so a second press doesn't read the list twice. */
  var __pondSavedPosts: boolean | undefined;
}

async function importList(): Promise<void> {
  if (globalThis.__pondSavedPosts) return;
  globalThis.__pondSavedPosts = true;
  const id = crypto.randomUUID();
  try {
    await sendMessage("savedPostsStart", { id });
    const result = await walkSavedPosts({
      document,
      origin: location.origin,
      resources: () =>
        performance.getEntriesByType("resource").map((entry) => entry.name),
      fetch: (url, init) => fetch(url, init),
      sleep: (ms) =>
        new Promise((resolve) => {
          setTimeout(resolve, ms);
        }),
      send: (page) => sendMessage("savedPostsPage", { id, ...page }),
    });
    if (result) await sendMessage("savedPostsEnd", { id, ...result });
  } finally {
    globalThis.__pondSavedPosts = false;
  }
}

/** A tab left open across an extension reload can't reach the background, and has nowhere to say so. */
function ignoreOrphaned() {}

/** The background injects this when you choose Import Saved Posts; it never runs on its own. */
export default defineContentScript({
  registration: "runtime",
  matches: ["https://www.linkedin.com/*"],
  main() {
    /** Injecting waits for whatever this returns, which would hold the popup open until the list ends. */
    void importList().catch(ignoreOrphaned);
  },
});
