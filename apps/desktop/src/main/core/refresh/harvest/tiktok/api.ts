import { session } from "electron";
import log from "electron-log/main.js";
import { browserUserAgent, PARTITION } from "../../harvest-window/constants";
import { uniqueIdFromTiktokHtml } from "./listing";

const HOME_URL = "https://www.tiktok.com/";

export async function probeTiktokHandle(
  partition: string = PARTITION,
): Promise<string | null> {
  /** Sent per request so the account's hidden windows keep a user agent that agrees with Sec-CH-UA. */
  const ses = session.fromPartition(partition);
  let res: Response;
  try {
    res = await ses.fetch(HOME_URL, {
      headers: {
        accept: "text/html,application/xhtml+xml",
        "user-agent": browserUserAgent(),
      },
    });
  } catch (error) {
    log.warn("[pond tiktok-api] homepage fetch threw", error);
    return null;
  }
  const html = await res.text();
  const handle = uniqueIdFromTiktokHtml(html);
  if (handle) {
    log.info("[pond tiktok-api] probed handle", handle);
    return handle;
  }
  if (!res.ok) {
    log.warn("[pond tiktok-api] homepage fetch failed", res.status);
  }
  return null;
}
