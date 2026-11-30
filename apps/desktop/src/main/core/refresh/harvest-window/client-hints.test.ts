import type { BrowserAgent } from "@pond/schema/session";
import { describe, expect, it } from "vitest";
import {
  presentClientHints,
  updatedBrowserAgent,
  usableBrowserAgent,
} from "./client-hints";

const chrome: BrowserAgent = {
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  brands: [
    { brand: "Chromium", version: "142" },
    { brand: "Google Chrome", version: "142" },
    { brand: "Not_A Brand", version: "99" },
  ],
  platform: "macOS",
  mobile: false,
};

const electronHeaders = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.7339.80 Safari/537.36",
  "sec-ch-ua": '"Chromium";v="140", "Not=A?Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "sec-ch-ua-full-version-list":
    '"Chromium";v="140.0.7339.80", "Not=A?Brand";v="24.0.0.0"',
  Cookie: 'li_at=abc; JSESSIONID="ajax:1"',
  Accept: "application/vnd.linkedin.normalized+json+2.1",
};

describe("presentClientHints", () => {
  it("sends the browser's user agent and client hints instead of Electron's", () => {
    expect(presentClientHints(electronHeaders, chrome)).toEqual({
      "User-Agent": chrome.userAgent,
      "sec-ch-ua":
        '"Chromium";v="142", "Google Chrome";v="142", "Not_A Brand";v="99"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"macOS"',
      Cookie: 'li_at=abc; JSESSIONID="ajax:1"',
      Accept: "application/vnd.linkedin.normalized+json+2.1",
    });
  });

  it("leaves requests alone when no browser agent is known", () => {
    expect(presentClientHints(electronHeaders, undefined)).toBe(
      electronHeaders,
    );
  });
});

describe("usableBrowserAgent", () => {
  it("keeps a Chromium browser's agent", () => {
    expect(usableBrowserAgent(chrome)).toBe(chrome);
  });

  it("drops an agent from another engine", () => {
    expect(
      usableBrowserAgent({
        ...chrome,
        brands: [{ brand: "Firefox", version: "140" }],
      }),
    ).toBeNull();
  });
});

describe("updatedBrowserAgent", () => {
  const updated: BrowserAgent = {
    ...chrome,
    userAgent: chrome.userAgent.replace("Chrome/142", "Chrome/143"),
    brands: [
      { brand: "Google Chrome", version: "143" },
      { brand: "Not A(Brand", version: "8" },
      { brand: "Chromium", version: "143" },
    ],
  };

  it("follows the same browser to its new version", () => {
    expect(updatedBrowserAgent(chrome, updated)).toBe(updated);
  });

  it("keeps an Account's agent when another browser pushes a session", () => {
    const arc: BrowserAgent = {
      ...updated,
      brands: [
        { brand: "Chromium", version: "143" },
        { brand: "Not A(Brand", version: "8" },
      ],
    };
    expect(updatedBrowserAgent(chrome, arc)).toBeNull();
  });

  it("changes nothing when the agent is unchanged or was never stored", () => {
    expect(updatedBrowserAgent(chrome, chrome)).toBeNull();
    expect(updatedBrowserAgent(undefined, updated)).toBeNull();
  });
});
