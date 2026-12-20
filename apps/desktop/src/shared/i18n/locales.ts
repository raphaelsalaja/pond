import type { InterfaceLanguage } from "@pond/schema/db";

export const LOCALES = ["en", "zh-CN", "ko"] as const;

export type Locale = (typeof LOCALES)[number];

export function isLocale(value: string): value is Locale {
  return LOCALES.some((locale) => locale === value);
}

/** Maps a BCP 47 tag to the interface language that speaks it, or nothing when Pond has none. */
export function matchLocale(tag: string): Locale | undefined {
  let parsed: Intl.Locale;
  try {
    parsed = new Intl.Locale(tag).maximize();
  } catch {
    return undefined;
  }
  if (parsed.language === "en") return "en";
  if (parsed.language === "zh" && parsed.script === "Hans") return "zh-CN";
  if (parsed.language === "ko") return "ko";
  return undefined;
}

/** `system` takes the first of the operating system's preferred languages that Pond speaks, else English. */
export function resolveLocale(
  language: InterfaceLanguage,
  preferred: ReadonlyArray<string>,
): Locale {
  if (language !== "system") return language;
  for (const tag of preferred) {
    const match = matchLocale(tag);
    if (match) return match;
  }
  return "en";
}

/**
 * Dates and numbers follow the system region. A translated interface whose language the region
 * doesn't speak formats in that language, so a Chinese window never shows English month names.
 */
export function formattingLocale(
  locale: Locale,
  systemLocale: string | undefined,
): string | undefined {
  if (locale === "en") return systemLocale;
  if (systemLocale && matchLocale(systemLocale) === locale) return systemLocale;
  return locale;
}
