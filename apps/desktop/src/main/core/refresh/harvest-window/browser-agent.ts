import type { BrowserAgent } from "@pond/schema/session";
import type { Session } from "electron";
import { accountIdForPartition, getAccount } from "../../sync/accounts";
import { presentClientHints, usableBrowserAgent } from "./client-hints";
import { browserUserAgent } from "./constants";

const agentsByPartition = new Map<string, BrowserAgent>();
const presenting = new WeakSet<Session>();

/** Windows on the partition present this agent from their next request on; without a usable one they fall back to Pond's own. */
export function rememberBrowserAgent(
  partition: string,
  agent: BrowserAgent | undefined,
): void {
  const usable = usableBrowserAgent(agent);
  if (usable) agentsByPartition.set(partition, usable);
  else agentsByPartition.delete(partition);
}

/** Reads the agent an Account kept from its last import, once per partition. */
export async function loadBrowserAgent(partition: string): Promise<void> {
  if (agentsByPartition.has(partition)) return;
  const accountId = accountIdForPartition(partition);
  if (!accountId) return;
  const account = await getAccount(accountId);
  rememberBrowserAgent(partition, account?.browser);
}

function userAgentForPartition(partition: string): string {
  return agentsByPartition.get(partition)?.userAgent ?? browserUserAgent();
}

/** Pond borrows your browser's session, so its windows must look like that browser: LinkedIn signs out every copy of a session it sees under a second user agent. */
export function presentBrowserAgent(
  persistent: Session,
  partition: string,
): void {
  persistent.setUserAgent(userAgentForPartition(partition));
  if (presenting.has(persistent)) return;
  presenting.add(persistent);
  persistent.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({
      requestHeaders: presentClientHints(
        details.requestHeaders,
        agentsByPartition.get(partition),
      ),
    });
  });
}
