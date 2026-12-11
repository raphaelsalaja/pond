import type { Cookie } from "electron";
import { describe, expect, it } from "vitest";
import { importableCookie, signsInInApp } from "./source-sign-in";

describe("signsInInApp", () => {
  it("signs in to cookie sources in a Pond window", () => {
    expect(signsInInApp("instagram")).toBe(true);
    expect(signsInInApp("twitter")).toBe(true);
  });

  it("keeps YouTube in the browser, where Google allows sign-in", () => {
    expect(signsInInApp("youtube")).toBe(false);
  });

  it("skips sources with no sign-in page or cookie domain", () => {
    expect(signsInInApp("bluesky")).toBe(false);
    expect(signsInInApp("web")).toBe(false);
    expect(signsInInApp("local")).toBe(false);
  });
});

describe("importableCookie", () => {
  it("keeps every field the import writes back", () => {
    const cookie: Cookie = {
      name: "sessionid",
      value: "abc",
      domain: ".instagram.com",
      hostOnly: false,
      path: "/",
      secure: true,
      httpOnly: true,
      session: false,
      expirationDate: 1_900_000_000,
      sameSite: "lax",
    };
    expect(importableCookie(cookie)).toEqual({
      name: "sessionid",
      value: "abc",
      domain: ".instagram.com",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      expirationDate: 1_900_000_000,
      hostOnly: false,
    });
  });

  it("fills the defaults a session cookie leaves out", () => {
    const cookie: Cookie = {
      name: "a",
      value: "b",
      session: true,
      sameSite: "unspecified",
    };
    expect(importableCookie(cookie)).toMatchObject({
      domain: "",
      path: "/",
      secure: false,
      httpOnly: false,
      expirationDate: null,
    });
  });
});
