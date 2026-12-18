import { describe, expect, it } from "vitest";
import { currentResume, parseResume } from "./interface-locale";

describe("coming back after a language change", () => {
  it("keeps the page the window was on", () => {
    const resume = currentResume("/inbox?view=grid", {
      open: false,
      section: "general",
    });
    expect(parseResume(JSON.stringify(resume))).toEqual({
      path: "/inbox?view=grid",
      settings: null,
    });
  });

  it("keeps the Settings page open over it, since Settings isn't a route", () => {
    const resume = currentResume("/", { open: true, section: "general" });
    expect(parseResume(JSON.stringify(resume))).toEqual({
      path: "/",
      settings: "general",
    });
  });

  it("treats a missing or damaged record as a normal launch", () => {
    expect(parseResume(null)).toBeNull();
    expect(parseResume("not json")).toBeNull();
    expect(parseResume(JSON.stringify({ path: 4 }))).toBeNull();
  });
});
