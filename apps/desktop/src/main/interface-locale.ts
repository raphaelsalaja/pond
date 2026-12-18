import type { Prefs } from "@pond/schema/db";
import { getLocale, setLocale } from "../shared/i18n";
import { resolveLocale } from "../shared/i18n/locales";
import type { Locale } from "../shared/i18n/locales";

interface SyncDeps {
  prefs: Prefs;
  subscribePrefs: (listener: (prefs: Prefs) => void) => () => void;
  /** The operating system's preferred languages, most preferred first. */
  preferredLanguages: () => ReadonlyArray<string>;
  /** Runs after the language changes, to rebuild menus and reload windows in it. */
  onChange: (locale: Locale) => void;
}

/**
 * Sets the interface language from the saved choice before the first menu or window is built,
 * then follows the Language setting while Pond runs.
 */
export function syncInterfaceLocale(deps: SyncDeps): () => void {
  const apply = (prefs: Prefs): boolean => {
    const next = resolveLocale(
      prefs.system.language,
      deps.preferredLanguages(),
    );
    if (next === getLocale()) return false;
    setLocale(next);
    return true;
  };
  apply(deps.prefs);
  return deps.subscribePrefs((prefs) => {
    if (apply(prefs)) deps.onChange(getLocale());
  });
}
