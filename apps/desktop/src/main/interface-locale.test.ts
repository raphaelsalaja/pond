import { DEFAULT_PREFS } from "@pond/schema/db";
import type { InterfaceLanguage, Prefs } from "@pond/schema/db";
import { afterEach, describe, expect, it } from "vitest";
import { getLocale, setLocale } from "../shared/i18n";
import type { Locale } from "../shared/i18n/locales";
import { syncInterfaceLocale } from "./interface-locale";

function prefs(language: InterfaceLanguage): Prefs {
  return {
    ...DEFAULT_PREFS,
    system: { ...DEFAULT_PREFS.system, language },
  };
}

function harness(initial: InterfaceLanguage, preferred: Array<string>) {
  const listeners = new Set<(next: Prefs) => void>();
  const changes: Array<Locale> = [];
  const stop = syncInterfaceLocale({
    prefs: prefs(initial),
    subscribePrefs: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    preferredLanguages: () => preferred,
    onChange: (locale) => changes.push(locale),
  });
  return {
    changes,
    stop,
    choose(language: InterfaceLanguage) {
      for (const listener of listeners) listener(prefs(language));
    },
  };
}

afterEach(() => setLocale("en"));

describe("syncInterfaceLocale", () => {
  it("sets the saved language before anything is built, without a change event", () => {
    const sync = harness("zh-CN", ["en-US"]);
    expect(getLocale()).toBe("zh-CN");
    expect(sync.changes).toEqual([]);
  });

  it("follows the system language when set to System Default", () => {
    harness("system", ["zh-Hans-CN"]);
    expect(getLocale()).toBe("zh-CN");
    harness("system", ["ko-KR"]);
    expect(getLocale()).toBe("ko");
  });

  it("reports a change once, when the language actually changes", () => {
    const sync = harness("system", ["en-US"]);
    sync.choose("en");
    expect(sync.changes).toEqual([]);
    sync.choose("zh-CN");
    sync.choose("zh-CN");
    expect(sync.changes).toEqual(["zh-CN"]);
    sync.choose("system");
    expect(sync.changes).toEqual(["zh-CN", "en"]);
    expect(getLocale()).toBe("en");
  });

  it("stops following the setting once unsubscribed", () => {
    const sync = harness("en", ["en-US"]);
    sync.stop();
    sync.choose("zh-CN");
    expect(getLocale()).toBe("en");
  });
});
