/// <reference lib="dom" />

import type { JsonValue } from "@pond/schema/json";
import { captureFromPageDom } from "../from-page";
import type { HarvestAdaptCtx } from "../from-page";
import { buildItemExpression } from "../lib/expression";
import { inPageFacebookNormalize } from "./normalize";
import type { FacebookPostPage } from "./normalize";

export function buildExpression(postId: string): string {
  return buildItemExpression(
    inPageFacebookNormalize,
    inPageFacebookHarvest,
    postId,
  );
}

/** The post streams in after load, so the harvest waits for it before falling back to the share tags. */
async function inPageFacebookHarvest(
  postId: string,
  norm: ReturnType<typeof inPageFacebookNormalize>,
): Promise<FacebookPostPage | null> {
  const BLOCKED = /^\/(?:checkpoint|login)/;
  for (let attempt = 0; attempt < 24; attempt++) {
    if (BLOCKED.test(location.pathname)) return null;
    const page = norm.postPage(norm.embedded(document), postId);
    if (page) return page;
    await new Promise((resolve) => {
      setTimeout(resolve, 500);
    });
  }

  const meta = (key: string): string =>
    norm.clean(
      document
        .querySelector(`meta[property="${key}"], meta[name="${key}"]`)
        ?.getAttribute("content"),
    );
  const description = meta("og:description");
  const title = norm.titleFrom(meta("og:title"));
  if (!title && !description) return null;
  const page: FacebookPostPage = { mediaUrls: [], meta: {} };
  if (description) page.description = description;
  if (title) page.title = title;
  const image = meta("og:image");
  if (image.startsWith("https://")) {
    page.mediaUrls.push({ url: image, type: "image" });
  }
  return page;
}

export function adapt(raw: JsonValue, ctx: HarvestAdaptCtx) {
  return captureFromPageDom(raw, ctx);
}
