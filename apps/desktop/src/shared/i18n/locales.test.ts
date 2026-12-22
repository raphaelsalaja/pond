import { describe, expect, it } from "vitest";
import { formattingLocale, matchLocale, resolveLocale } from "./locales";

describe("matchLocale", () => {
  it.each([
    ["en", "en"],
    ["en-GB", "en"],
    ["zh", "zh-CN"],
    ["zh-CN", "zh-CN"],
    ["zh-Hans", "zh-CN"],
    ["zh-Hans-CN", "zh-CN"],
    ["zh-SG", "zh-CN"],
    ["ko", "ko"],
    ["ko-KR", "ko"],
    ["ko-Hang-KR", "ko"],
  ])("reads %s as %s", (tag, locale) => {
    expect(matchLocale(tag)).toBe(locale);
  });

  it.each([
    "zh-TW",
    "zh-HK",
    "zh-Hant",
    "zh-Hant-TW",
    "ja-JP",
    "de",
    "not a tag",
  ])("has no interface language for %s", (tag) => {
    expect(matchLocale(tag)).toBeUndefined();
  });
});

describe("resolveLocale", () => {
  it("uses the chosen language whatever the system prefers", () => {
    expect(resolveLocale("zh-CN", ["en-US"])).toBe("zh-CN");
    expect(resolveLocale("ko", ["en-US"])).toBe("ko");
    expect(resolveLocale("en", ["zh-Hans-CN"])).toBe("en");
  });

  it("follows the first preferred system language Pond speaks", () => {
    expect(resolveLocale("system", ["zh-Hans-CN", "en-US"])).toBe("zh-CN");
    expect(resolveLocale("system", ["ko-KR", "en-US"])).toBe("ko");
    expect(resolveLocale("system", ["ja-JP", "zh-Hans-CN", "en-US"])).toBe(
      "zh-CN",
    );
    expect(resolveLocale("system", ["ja-JP", "ko-KR", "en-US"])).toBe("ko");
    expect(resolveLocale("system", ["en-GB", "zh-Hans-CN"])).toBe("en");
  });

  it("keeps Traditional Chinese readers in English rather than Simplified", () => {
    expect(resolveLocale("system", ["zh-Hant-TW"])).toBe("en");
  });

  it("falls back to English when the system prefers nothing Pond speaks", () => {
    expect(resolveLocale("system", ["fr-FR", "de-DE"])).toBe("en");
    expect(resolveLocale("system", [])).toBe("en");
  });
});

describe("formattingLocale", () => {
  it("keeps the system region for an English interface", () => {
    expect(formattingLocale("en", "de-DE")).toBe("de-DE");
    expect(formattingLocale("en", "zh-Hans-CN")).toBe("zh-Hans-CN");
    expect(formattingLocale("en", undefined)).toBeUndefined();
  });

  it("keeps a region that speaks the interface language", () => {
    expect(formattingLocale("zh-CN", "zh-Hans-SG")).toBe("zh-Hans-SG");
    expect(formattingLocale("ko", "ko-KR")).toBe("ko-KR");
  });

  it("formats in the interface language when the region doesn't speak it", () => {
    expect(formattingLocale("zh-CN", "en-US")).toBe("zh-CN");
    expect(formattingLocale("zh-CN", undefined)).toBe("zh-CN");
    expect(formattingLocale("ko", "en-US")).toBe("ko");
    expect(formattingLocale("ko", undefined)).toBe("ko");
  });
});
