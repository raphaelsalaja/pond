// @vitest-environment node

import { runInContext } from "node:vm";
import type { JsonValue } from "@pond/schema/json";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  readPageChallenge,
  waitPastPageChallenge,
} from "../../harvest-window/navigation";
import { challengeExpression } from "./challenge";
import { adapt, buildExpression } from "./item";

const VIDEO_ID = "6718335390845095173";
const VIDEO_URL = `https://www.tiktok.com/@scout2015/video/${VIDEO_ID}`;

const WAF_PAGE = `<!doctype html><html><head>
<script id="slardar-config" type="application/json">{"slardarClient":"SlardarWAF"}</script>
</head><body>Please wait...<p id="wci" class="_wafchallengeid"></p></body></html>`;

const CAPTCHA_PAGE = `<!doctype html><html><body><div id="captcha-container"></div></body></html>`;

const VIDEO_PAGE = `<!doctype html><html><body>
<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(
  {
    __DEFAULT_SCOPE__: {
      "webapp.video-detail": {
        itemInfo: {
          itemStruct: {
            id: VIDEO_ID,
            desc: "Scout rides a scooter",
            author: { uniqueId: "scout2015" },
          },
        },
      },
    },
  },
)}</script>
<script id="slardar-config" type="application/json">{}</script>
<video></video></body></html>`;

/** A harvest window that serves the next page after each read, as a reload would. */
function harvestPage(pages: Array<string>) {
  const doms = pages.map(
    (html) => new JSDOM(html, { url: VIDEO_URL, runScripts: "outside-only" }),
  );
  let reads = 0;
  return {
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    executeJavaScript: async (expression: string) => {
      const index = Math.min(reads, doms.length - 1);
      reads += 1;
      const dom = doms[index];
      if (!dom) throw new Error("no page");
      const value: JsonValue = await runInContext(
        expression,
        dom.getInternalVMContext(),
      );
      return value;
    },
  };
}

describe("TikTok bot check", () => {
  it("tells the script challenge, the captcha, and a video apart", async () => {
    const read = (html: string) =>
      readPageChallenge(harvestPage([html]), challengeExpression);
    expect(await read(WAF_PAGE)).toBe("challenge");
    expect(await read(CAPTCHA_PAGE)).toBe("captcha");
    expect(await read(VIDEO_PAGE)).toBeNull();
  });

  it("reads the video once the window passes the challenge", async () => {
    const page = harvestPage([WAF_PAGE, VIDEO_PAGE]);
    expect(await waitPastPageChallenge(page, challengeExpression, 5000)).toBe(
      true,
    );
    const raw = await page.executeJavaScript(buildExpression(VIDEO_ID));
    const capture = adapt(raw, {
      source: "tiktok",
      url: VIDEO_URL,
      sourceId: VIDEO_ID,
    });
    expect(capture?.title).toBe("Scout rides a scooter");
    expect(capture?.author?.handle).toBe("scout2015");
  });

  it("gives up on a challenge the window never passes", async () => {
    const page = harvestPage([WAF_PAGE]);
    expect(await waitPastPageChallenge(page, challengeExpression, 0)).toBe(
      false,
    );
  });

  it("leaves a captcha over a readable page to the harvest", async () => {
    const page = harvestPage([CAPTCHA_PAGE]);
    expect(await waitPastPageChallenge(page, challengeExpression, 0)).toBe(
      true,
    );
  });

  it("does not call a closed window challenged", async () => {
    const page = { ...harvestPage([WAF_PAGE]), isDestroyed: () => true };
    expect(await waitPastPageChallenge(page, challengeExpression, 0)).toBe(
      true,
    );
  });
});
