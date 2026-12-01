/// <reference lib="dom" />

import type { JsonObject, JsonValue } from "@pond/schema/json";
import { captureFromPageDom } from "../from-page";
import type { HarvestAdaptCtx } from "../from-page";
import { buildItemExpression } from "../lib/expression";
import { carouselMediaFromValue } from "./carousel";
import { inPagePinterestNormalize } from "./normalize";
import type { PinterestPinPage } from "./normalize";

export function buildExpression(pinId: string): string {
  return buildItemExpression(
    inPagePinterestNormalize,
    inPagePinterestHarvest,
    pinId,
  );
}

async function inPagePinterestHarvest(
  _pinId: string,
  norm: ReturnType<typeof inPagePinterestNormalize>,
): Promise<PinterestPinPage | null> {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    if (
      document.querySelector(
        '[data-test-id="pin-closeup-image"], [data-test-id="pinImg"], img[src*="pinimg.com"]',
      )
    ) {
      break;
    }
    await new Promise((r) => {
      setTimeout(r, 250);
    });
  }
  return norm.extractPinPageMeta();
}

function isJsonObject(value: JsonValue): value is JsonObject {
  return Object(value) === value && !Array.isArray(value);
}

function withCarouselMedia(raw: JsonValue): JsonValue {
  if (!isJsonObject(raw)) return raw;
  if (raw.carousel === undefined) return raw;
  const next: JsonObject = { ...raw };
  delete next.carousel;
  const media = carouselMediaFromValue(raw.carousel);
  if (media.length === 0) return next;
  next.mediaUrls = media.map((entry) => {
    const item: JsonObject = { url: entry.url, type: entry.type };
    if (entry.posterUrl) item.poster = entry.posterUrl;
    return item;
  });
  const first = media[0];
  if (first) {
    next.mediaUrl = first.posterUrl ?? first.url;
    next.mediaType = first.type;
  }
  return next;
}

export function adapt(raw: JsonValue, ctx: HarvestAdaptCtx) {
  return captureFromPageDom(withCarouselMedia(raw), ctx);
}
