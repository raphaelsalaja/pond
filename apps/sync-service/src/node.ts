import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { createApp } from "./app";
import { createConsoleMailer } from "./mail";
import { createFolderObjects, createSqliteDatabase } from "./node-ports";

/**
 * Pond Sync on your own computer or server: accounts in SQLite and Library objects in a folder.
 * Sign-in codes print to the console, and there's no billing.
 *
 *   pnpm --filter @pond/sync-service serve <data folder> [port] [host]
 */

export function migrations(): Array<string> {
  const folder = new URL("../migrations/", import.meta.url);
  return readdirSync(folder)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(new URL(name, folder), "utf8"));
}

export async function toRequest(
  incoming: IncomingMessage,
  origin: string,
): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (Array.isArray(value))
      for (const item of value) headers.append(name, item);
    else if (value !== undefined) headers.set(name, value);
  }
  const method = incoming.method ?? "GET";
  const init: RequestInit = { method, headers };
  // Objects are at most 16 MiB, so the body is read whole rather than streamed.
  if (method !== "GET" && method !== "HEAD")
    init.body = new Uint8Array(await buffer(incoming));
  return new Request(new URL(incoming.url ?? "/", origin), init);
}

export async function sendResponse(
  response: Response,
  outgoing: ServerResponse,
): Promise<void> {
  outgoing.statusCode = response.status;
  response.headers.forEach((value, name) => outgoing.setHeader(name, value));
  outgoing.end(
    response.body ? Buffer.from(await response.arrayBuffer()) : undefined,
  );
}

function main(): void {
  const [folder, portText = "8787", host = "127.0.0.1"] = process.argv.slice(2);
  if (!folder) {
    // oxlint-disable-next-line no-console -- the self-hosted server reports to its terminal
    console.error(
      "Usage: pnpm --filter @pond/sync-service serve <data folder> [port] [host]",
    );
    process.exit(1);
  }
  mkdirSync(folder, { recursive: true });
  const port = Number(portText);
  const publicUrl =
    process.env["POND_SYNC_PUBLIC_URL"] ?? `http://${host}:${port}`;
  const app = createApp({
    db: createSqliteDatabase(join(folder, "accounts.db"), migrations()),
    objects: createFolderObjects(join(folder, "objects")),
    mail: createConsoleMailer(),
    billing: null,
    config: {
      publicUrl,
      quotaBytes:
        Number(process.env["POND_SYNC_QUOTA_GB"] ?? "1000") * 1024 ** 3,
      trialDays: Number(process.env["POND_SYNC_TRIAL_DAYS"] ?? "36500"),
      codePepper: process.env["POND_SYNC_CODE_PEPPER"] ?? "pond-sync-local",
    },
  });
  createServer((incoming, outgoing) => {
    void toRequest(incoming, publicUrl)
      .then((request) => app.fetch(request))
      .then((response) => sendResponse(response, outgoing))
      .catch((cause: unknown) => {
        // oxlint-disable-next-line no-console -- the self-hosted server reports to its terminal
        console.error(cause);
        outgoing.statusCode = 500;
        outgoing.end();
      });
  }).listen(port, host, () => {
    // oxlint-disable-next-line no-console -- the self-hosted server reports to its terminal
    console.log(`Pond Sync listening on ${publicUrl}`);
  });
}

if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
)
  main();
