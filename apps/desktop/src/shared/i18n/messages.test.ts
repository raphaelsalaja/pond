import { afterEach, describe, expect, it } from "vitest";
import { getLocale, messages, setLocale } from ".";

afterEach(() => setLocale("en"));

describe("messages", () => {
  it("reads English outside a window that was given a language", () => {
    expect(getLocale()).toBe("en");
    expect(messages("settings")("dialogLabel")).toBe("Settings");
  });

  it("reads the active language on every call", () => {
    const t = messages("settings");
    setLocale("zh-CN");
    expect(t("dialogLabel")).toBe("设置");
    setLocale("ko");
    expect(t("dialogLabel")).toBe("설정");
    setLocale("en");
    expect(t("dialogLabel")).toBe("Settings");
  });

  it("fills placeholders by name, in the order each language writes them", () => {
    const t = messages("commandMenu");
    expect(t("backLabel", { title: "Inbox" })).toBe("Back from Inbox");
    setLocale("zh-CN");
    expect(t("backLabel", { title: "收件箱" })).toBe("从“收件箱”返回");
    setLocale("ko");
    expect(t("backLabel", { title: "수신함" })).toBe("수신함에서 뒤로");
  });

  it("picks the plural form each language's rules call for", () => {
    const t = messages("commandMenu");
    expect(t("resultsAnnouncement", { count: 1 })).toBe("1 result");
    expect(t("resultsAnnouncement", { count: 0 })).toBe("0 results");
    expect(t("resultsAnnouncement", { count: 12 })).toBe("12 results");
    setLocale("zh-CN");
    expect(t("resultsAnnouncement", { count: 1 })).toBe("1 个结果");
    expect(t("resultsAnnouncement", { count: 12 })).toBe("12 个结果");
    setLocale("ko");
    expect(t("resultsAnnouncement", { count: 1 })).toBe("검색 결과 1개");
    expect(t("resultsAnnouncement", { count: 12 })).toBe("검색 결과 12개");
  });

  it("splits a message around elements given for its placeholders", () => {
    const t = messages("sources");
    const link = { element: "Settings link" };
    const parts = t.parts("automaticOffDescription", { link });
    expect(parts).toEqual(["Automatic fetching is off in the ", link, "."]);
  });

  it("refuses a missing or misnamed placeholder when it compiles", () => {
    const t = messages("commandMenu");
    expect(() => {
      // @ts-expect-error `title` is required
      t("backLabel");
      // @ts-expect-error `name` isn't one of this message's placeholders
      t("backLabel", { name: "Inbox" });
      // @ts-expect-error a plural message needs `count`
      t("resultsAnnouncement");
      // @ts-expect-error a message without placeholders takes no values
      t("allActionsLabel", { count: 1 });
    }).not.toThrow();
  });

  it("shows the key for a message the catalog doesn't have, rather than nothing", () => {
    const t = messages("settings");
    // @ts-expect-error the key isn't in the catalog
    expect(t("noSuchMessage")).toBe("noSuchMessage");
  });
});
