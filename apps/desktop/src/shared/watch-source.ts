import type { Source } from "@pond/schema/source-ids";
import { watchSourceLabel } from "@pond/schema/watches";
import { messages } from "./i18n";

const t = messages("sources");

/** A Watch's source as the interface names it: an RSS feed in the active language, a site by its brand. */
export function watchSourceName(source: Source): string {
  return source === "web" ? t("rssFeedLabel") : watchSourceLabel(source);
}
