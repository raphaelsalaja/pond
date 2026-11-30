import { isChromiumAgent } from "@pond/schema/session";
import type { BrowserAgent } from "@pond/schema/session";
import type { OnBeforeSendHeadersListenerDetails } from "electron";

/** Client hints a borrowed agent can't answer for; sent as is, they would still name Electron's Chromium build. */
const UNMATCHED_HINTS = new Set([
  "sec-ch-ua-arch",
  "sec-ch-ua-bitness",
  "sec-ch-ua-full-version",
  "sec-ch-ua-full-version-list",
  "sec-ch-ua-model",
  "sec-ch-ua-platform-version",
  "sec-ch-ua-wow64",
]);

/** Chromium adds a decoy brand whose name changes with each version, so it says nothing about which browser this is. */
const DECOY_BRAND = /not.a.brand/i;

/** Returns the agent Pond can present, or null when it came from another engine. */
export function usableBrowserAgent(
  agent: BrowserAgent | undefined,
): BrowserAgent | null {
  return agent && isChromiumAgent(agent) ? agent : null;
}

function browserProduct(agent: BrowserAgent): string {
  const brands = agent.brands
    .map((b) => b.brand)
    .filter((brand) => !DECOY_BRAND.test(brand))
    .sort();
  return [...brands, agent.platform, String(agent.mobile)].join("\n");
}

/** Returns the incoming agent when it is the stored browser at another version, or null when nothing should change. */
export function updatedBrowserAgent(
  stored: BrowserAgent | undefined,
  incoming: BrowserAgent,
): BrowserAgent | null {
  if (!stored || stored.userAgent === incoming.userAgent) return null;
  return browserProduct(stored) === browserProduct(incoming) ? incoming : null;
}

type RequestHeaders = OnBeforeSendHeadersListenerDetails["requestHeaders"];

/** Rewrites the user agent and Chromium's own client hints to the browser's, and drops the hints the browser didn't report. */
export function presentClientHints(
  headers: RequestHeaders,
  agent: BrowserAgent | undefined,
): RequestHeaders {
  if (!agent) return headers;
  const out: RequestHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase();
    if (UNMATCHED_HINTS.has(key)) continue;
    if (key === "user-agent") {
      out[name] = agent.userAgent;
    } else if (key === "sec-ch-ua") {
      out[name] = agent.brands
        .map((b) => `"${b.brand}";v="${b.version}"`)
        .join(", ");
    } else if (key === "sec-ch-ua-mobile") {
      out[name] = agent.mobile ? "?1" : "?0";
    } else if (key === "sec-ch-ua-platform") {
      out[name] = `"${agent.platform}"`;
    } else {
      out[name] = value;
    }
  }
  return out;
}
