/// <reference lib="dom" />

import type { PageChallenge } from "../../harvest-window/navigation";

export const challengeExpression = `(${inPageTiktokChallenge.toString()})()`;

/** SlardarWAF answers with a small script page in place of the video. A browser that passes it reloads into the real page, while a captcha waits for a person. */
function inPageTiktokChallenge(): PageChallenge | null {
  const hydrated = document.querySelector(
    "#__UNIVERSAL_DATA_FOR_REHYDRATION__, #SIGI_STATE",
  );
  if (
    !hydrated &&
    document.querySelector("#slardar-config, ._wafchallengeid")
  ) {
    return "challenge";
  }
  const captcha = document.querySelector(
    '#captcha-container, #captcha_container, .captcha_verify_container, [class*="captcha-verify"], [id*="verify-bar"]',
  );
  return captcha ? "captcha" : null;
}
