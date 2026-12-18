import { getLocale } from "@shared/i18n";
import { formattingLocale } from "@shared/i18n/locales";

/**
 * The locale dates and numbers format in: the OS region, or the interface language when the
 * region doesn't speak it. Only the library window receives the OS region; other windows
 * format with Chromium's locale.
 */
export const systemLocale: string | undefined = formattingLocale(
  getLocale(),
  globalThis.window?.pond?.systemLocale,
);
