import { messages } from "@shared/i18n";
import { startOfDay } from "@/shared/lib/start-of-day";
import { systemLocale } from "@/shared/lib/system-locale";

const t = messages("sources");

/** Null once the time has passed, as it does while a pause holds the walk back. */
function continueTime(at: string, now: Date): string | null {
  const date = new Date(at);
  if (!(date > now)) return null;
  const today = startOfDay(date) === startOfDay(now);
  return date.toLocaleTimeString(systemLocale, {
    weekday: today ? undefined : "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The status of a Source whose list Pond reads on by itself. */
export function continuesLabel(at: string, now = new Date()): string {
  const time = continueTime(at, now);
  return time
    ? t("statusContinuesLabel", { time })
    : t("statusContinuesSoonLabel");
}

export function continuesDescription(
  { at, tries }: { at: string; tries?: number },
  source: string,
  now = new Date(),
): string {
  const time = continueTime(at, now);
  if (time && tries) return t("restOfListRetryDescription", { source, time });
  return time
    ? t("restOfListDescription", { source, time })
    : t("restOfListSoonDescription", { source });
}
