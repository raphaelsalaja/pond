import { isElement, isHTMLTag } from "@pond/ui/dom";
import { onMessage, sendMessage } from "@/utils/messaging";
import type { PageItem } from "@/utils/messaging";
import { isXHost, xPostAt } from "@/utils/post-target";
import { getSettings, watchSettings } from "@/utils/settings";
import type { PondSettings } from "@/utils/types";

function webUrl(url: string | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

function itemAt(target: EventTarget | null): PageItem | null {
  if (!isElement(target) || target.closest("pond-overlay")) {
    return null;
  }
  const media = target.closest("img, video, picture");
  const image = isHTMLTag(media, "picture")
    ? media.querySelector("img")
    : media;
  if (isHTMLTag(image, "img")) {
    const url = webUrl(image.currentSrc || image.src);
    if (url) return { kind: "media", url, title: image.alt || undefined };
  }
  if (isHTMLTag(image, "video")) {
    const url = webUrl(image.currentSrc || image.src) ?? webUrl(image.poster);
    if (url) return { kind: "media", url };
  }
  const link = target.closest("a[href]");
  if (isHTMLTag(link, "a")) {
    const url = webUrl(link.href);
    const title = link.textContent?.trim().slice(0, 200);
    if (url) return { kind: "link", url, title: title || undefined };
  }
  const post = xPostAt(target, location.href);
  return post ? { kind: "link", url: post } : null;
}

/** A content script left behind by an extension reload can't reach the background, and the page has nowhere to show it. */
function ignoreOrphaned() {}

export default defineContentScript({
  matches: ["<all_urls>"],
  runAt: "document_idle",
  main(ctx) {
    let settings: PondSettings | null = null;
    void getSettings().then((current) => {
      settings = current;
    });
    const stop = watchSettings((next) => {
      settings = next;
    });
    ctx.onInvalidated(stop);

    /** The post the last right-click landed on, for the menu's Save Post. */
    let menuPost: string | null = null;
    if (isXHost(location.hostname)) {
      ctx.onInvalidated(onMessage("menuPost", () => menuPost));
    }

    ctx.addEventListener(
      window,
      "contextmenu",
      (event) => {
        menuPost = isElement(event.target)
          ? xPostAt(event.target, location.href)
          : null;
        if (!event.altKey || !settings?.altClick) return;
        const item = itemAt(event.target);
        if (!item) return;
        event.preventDefault();
        event.stopPropagation();
        void sendMessage("gesture", { kind: "alt-click", item }).catch(
          ignoreOrphaned,
        );
      },
      { capture: true },
    );
  },
});
