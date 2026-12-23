import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPondSyncClient, createPondSyncStore } from "@pond/sync";
import { createApp } from "../src/app";
import { createStripeBilling } from "../src/billing";
import { migrations } from "../src/node";
import {
  createFolderObjects,
  createMemoryObjects,
  createSqliteDatabase,
} from "../src/node-ports";
import type { ObjectStore } from "../src/ports";

/** A value in a test webhook's object, like Stripe sends. */
type StripeValue =
  | string
  | number
  | boolean
  | null
  | Array<StripeValue>
  | StripeObject;
interface StripeObject {
  [field: string]: StripeValue;
}

export const URL_BASE = "https://sync.test";
export const WEBHOOK_SECRET = "whsec_test";
export const DAY = 24 * 60 * 60 * 1000;

export interface StripeCall {
  method: string;
  path: string;
  form: URLSearchParams;
}

/** A Pond Sync server in memory, with a clock the test moves and Stripe answered locally. */
export function harness(
  options: {
    quotaBytes?: number;
    objects?: "memory" | "folder";
    /** Leave Stripe out, as on a server someone hosts themselves. */
    unbilled?: boolean;
  } = {},
) {
  const clock = { time: Date.UTC(2026, 11, 14) };
  const codes: Array<{ email: string; code: string }> = [];
  const stripeCalls: Array<StripeCall> = [];
  const memory = createMemoryObjects();
  const objects: ObjectStore =
    options.objects === "folder"
      ? createFolderObjects(mkdtempSync(join(tmpdir(), "pond-sync-objects-")))
      : memory;
  // SAFETY: the fake answers only the Stripe calls the service makes, which is all of fetch it uses.
  const stripeFetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(String(input));
    const call = {
      method: init?.method ?? "GET",
      path: url.pathname.replace(/^\/v1\//, ""),
      form: new URLSearchParams(String(init?.body ?? "")),
    };
    stripeCalls.push(call);
    if (call.path === "checkout/sessions")
      return Response.json({ url: "https://checkout.stripe.test/session" });
    if (call.path === "billing_portal/sessions")
      return Response.json({ url: "https://billing.stripe.test/portal" });
    return Response.json({ id: call.path, status: "canceled" });
  }) as typeof fetch;

  const db = createSqliteDatabase(":memory:", migrations());
  const app = createApp({
    db,
    objects,
    mail: { sendCode: async (email, code) => void codes.push({ email, code }) },
    billing: options.unbilled
      ? null
      : createStripeBilling({
          secretKey: "sk_test",
          webhookSecret: WEBHOOK_SECRET,
          priceId: "price_sync",
          fetch: stripeFetch,
        }),
    config: {
      publicUrl: URL_BASE,
      quotaBytes: options.quotaBytes ?? 1024 ** 3,
      trialDays: 14,
      codePepper: "pepper",
    },
    clock: { now: () => clock.time },
  });

  // SAFETY: the service's fetch handler takes any Request, which is all of fetch the client uses.
  const fetchApp = (async (input: string | URL | Request, init?: RequestInit) =>
    app.fetch(new Request(input, init))) as typeof fetch;

  async function signIn(email = "fish@example.com", device = "Mac") {
    const client = createPondSyncClient({ url: URL_BASE, fetch: fetchApp });
    await client.requestCode(email);
    const normalized = email.trim().toLowerCase();
    const code =
      codes.filter((sent) => sent.email === normalized).at(-1)?.code ?? "";
    clock.time += 31_000;
    const signedIn = await client.signIn(email, code, device);
    return {
      ...signedIn,
      client: createPondSyncClient({
        url: URL_BASE,
        fetch: fetchApp,
        token: signedIn.token,
      }),
      store: (libraryId: string) =>
        createPondSyncStore({
          url: URL_BASE,
          fetch: fetchApp,
          token: signedIn.token,
          libraryId,
        }),
    };
  }

  /** Sends a Stripe webhook signed the way Stripe signs it. */
  async function webhook(
    event: {
      id: string;
      type: string;
      created?: number;
      object: StripeObject;
    },
    secret = WEBHOOK_SECRET,
  ) {
    const body = JSON.stringify({
      id: event.id,
      type: event.type,
      created: event.created ?? Math.floor(clock.time / 1000),
      data: { object: event.object },
    });
    const timestamp = Math.floor(clock.time / 1000);
    const signature = createHmac("sha256", secret)
      .update(`${timestamp}.${body}`)
      .digest("hex");
    return app.fetch(
      new Request(`${URL_BASE}/v1/billing/webhook`, {
        method: "POST",
        headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
        body,
      }),
    );
  }

  return {
    app,
    clock,
    codes,
    stripeCalls,
    db,
    objects,
    /** What memory storage holds, for tests that look at the bytes. Empty with folder storage. */
    stored: memory.objects,
    fetch: fetchApp,
    signIn,
    webhook,
  };
}
