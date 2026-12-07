import { captureWithSeed, installInterceptor } from "@/utils/intercept";
import type { RequestLens } from "@/utils/intercept";
import { createPostCache } from "@/utils/post-cache";
import { rememberPinterestPins, seedFromPagePayloads } from "./pins";
import { pinIdFromBody } from "./save-request";

const SAVE_RE =
  /\/resource\/(?:Repin|RepinSave|BoardPickerSave|UserPin|Pin)Resource\/create\/?(?:\?|$)/i;

/** Reads that return pins: resource feeds and a pin's details, and Relay queries. */
const PIN_READ_RE =
  /\/(?:resource\/[A-Za-z]+Resource\/get\/?(?:\?|$)|_graphql\/)/;

function pagePayloads(): Iterable<string> {
  return Array.from(
    document.querySelectorAll("script:not([src])"),
    (script) => script.textContent ?? "",
  );
}

export function inject(): void {
  const emitted = new Set<string>();
  const pins = createPostCache("pinterest");
  installInterceptor({
    id: "pinterest",
    match: (req: RequestLens) =>
      (req.method === "POST" && SAVE_RE.test(req.url)) ||
      PIN_READ_RE.test(req.url),
    async onResponse(req, res) {
      if (!res.ok) return;
      if (!SAVE_RE.test(req.url)) {
        rememberPinterestPins(await res.readText(), pins);
        return;
      }
      const id = pinIdFromBody(await req.readBody());
      if (!id || emitted.has(id)) return;
      emitted.add(id);
      const seed =
        pins.seedFor(id) ??
        seedFromPagePayloads(
          pagePayloads(),
          id,
          Math.round(performance.timeOrigin),
        );
      captureWithSeed(
        `https://www.pinterest.com/pin/${id}/`,
        "pinterest:save",
        seed,
      );
    },
  });
}
