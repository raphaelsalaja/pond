import { z } from "zod";
import {
  BillingError,
  CheckoutSession,
  periodEnd,
  Subscription,
  WRITING_STATUSES,
} from "./billing";
import type { Billing, BillingEvent } from "./billing";
import type {
  Clock,
  Config,
  Mailer,
  ObjectStore,
  SqlDatabase,
  SqlStatement,
  StoredObject,
} from "./ports";
import { deviceToken, newId, sameText, sha256, signInCode } from "./secrets";

export interface Services {
  db: SqlDatabase;
  objects: ObjectStore;
  mail: Mailer;
  /** Null when no payment provider is set up, as on a server you host yourself. */
  billing: Billing | null;
  config: Config;
  clock?: Clock;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CODE_LIFETIME = 10 * MINUTE;
const CODE_RESEND_AFTER = 30_000;
const CODE_ATTEMPTS = 5;
/** A device's last seen time is written at most this often. */
const SEEN_EVERY = 60 * MINUTE;
/** The largest object a device may store. Chunks are 4 MiB before sealing. */
const MAX_OBJECT_BYTES = 16 * 1024 * 1024;
/** How often a write starts over because another device wrote the same object first. */
const WRITE_TRIES = 5;
const LIST_PAGE = 1000;

const LIBRARY_ID = /^[A-Za-z0-9_-]{8,64}$/;
const OBJECT_KEY = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

const AccountRow = z.object({
  id: z.string(),
  email: z.string(),
  created_at: z.number(),
  trial_ends_at: z.number(),
  quota_bytes: z.number(),
  used_bytes: z.number(),
  stripe_customer: z.string().nullable(),
  subscription_id: z.string().nullable(),
  subscription_status: z.string().nullable(),
  renews_at: z.number().nullable(),
  billing_event_at: z.number(),
});
type AccountRow = z.infer<typeof AccountRow>;

const DeviceFields = z.object({
  device_id: z.string(),
  last_seen_at: z.number(),
});
/** A device and its account in one row. Every account column is null when the account is gone. */
const SessionRow = z.union([
  AccountRow.extend(DeviceFields.shape),
  DeviceFields.extend({ id: z.null() }),
]);
const CodeRow = z.object({
  code_hash: z.string(),
  expires_at: z.number(),
});
const CreatedRow = z.object({ created_at: z.number() });
const IdRow = z.object({ id: z.string() });
const UsedRow = z.object({ used_bytes: z.number() });
const DeviceListRow = z.object({
  id: z.string(),
  name: z.string(),
  created_at: z.number(),
  last_seen_at: z.number(),
});
const LibraryRow = z.object({
  library_id: z.string(),
  created_at: z.number(),
  updated_at: z.number(),
  used_bytes: z.number(),
});

async function one<T>(
  schema: z.ZodType<T>,
  statement: SqlStatement,
): Promise<T | null> {
  const row = await statement.first();
  return row === null ? null : schema.parse(row);
}

async function many<T>(
  schema: z.ZodType<T>,
  statement: SqlStatement,
): Promise<Array<T>> {
  const { results } = await statement.all();
  return results.map((row) => schema.parse(row));
}

interface Session {
  account: AccountRow;
  deviceId: string;
}

export type PlanStatus = "trial" | "active" | "past_due" | "expired";

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

type JsonValue =
  | string
  | number
  | boolean
  | null
  | Array<JsonValue>
  | JsonObject;
interface JsonObject {
  [field: string]: JsonValue;
}

function json(body: JsonObject, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function failure(error: HttpError): Response {
  return json({ error: error.code, message: error.message }, error.status);
}

async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const body: unknown = await request.json().catch(() => {
    throw new HttpError(400, "bad_request", "Send a JSON body.");
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(
      400,
      "bad_request",
      parsed.error.issues[0]?.message ?? "Check the request.",
    );
  }
  return parsed.data;
}

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: "Enter an email address like name@example.com." }));
const deviceName = z.string().trim().min(1).max(100);

function planStatus(
  account: AccountRow,
  now: number,
  billed: boolean,
): PlanStatus {
  /** A server with no payment provider has no plans to sell: an account it lets write is active. */
  if (!billed) return canWrite(account, now) ? "active" : "expired";
  const subscription = account.subscription_status;
  if (subscription === "active" || subscription === "trialing") return "active";
  if (subscription === "past_due") return "past_due";
  return now < account.trial_ends_at ? "trial" : "expired";
}

function canWrite(account: AccountRow, now: number): boolean {
  return (
    now < account.trial_ends_at ||
    (account.subscription_status !== null &&
      WRITING_STATUSES.has(account.subscription_status))
  );
}

function accountView(account: AccountRow, now: number, billed: boolean) {
  return {
    id: account.id,
    email: account.email,
    plan: {
      status: planStatus(account, now, billed),
      canWrite: canWrite(account, now),
      trialEndsAt: new Date(account.trial_ends_at).toISOString(),
      renewsAt:
        account.renews_at === null
          ? null
          : new Date(account.renews_at).toISOString(),
      manageable: account.stripe_customer !== null,
    },
    usage: { usedBytes: account.used_bytes, quotaBytes: account.quota_bytes },
  };
}

function objectKey(accountId: string, libraryId: string, key = ""): string {
  return `accounts/${accountId}/libraries/${libraryId}/${key}`;
}

const DONE_PAGE = (title: string, line: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { display: grid; place-items: center; min-height: 100vh; margin: 0; background: Canvas; color: CanvasText; }
  main { max-width: 28rem; padding: 24px; text-align: center; }
  h1 { font-size: 20px; font-weight: 600; margin: 0 0 8px; }
  p { font-size: 14px; line-height: 22px; margin: 0; opacity: 0.7; }
</style></head>
<body><main><h1>${title}</h1><p>${line}</p></main></body></html>`;

function checkLibrary(libraryId: string): void {
  if (!LIBRARY_ID.test(libraryId))
    throw new HttpError(400, "bad_library", "That isn't a Library id.");
}

function checkKey(key: string): void {
  if (
    key.length > 512 ||
    !OBJECT_KEY.test(key) ||
    key.split("/").some((part) => part.startsWith("."))
  ) {
    throw new HttpError(400, "bad_key", "That isn't a key Pond writes.");
  }
}

export function createApp(services: Services) {
  const { db, objects, mail, billing, config } = services;
  const clock = services.clock ?? { now: () => Date.now() };

  async function hashCode(email: string, code: string): Promise<string> {
    return sha256(`${config.codePepper}\n${email}\n${code}`);
  }

  async function accountById(id: string): Promise<AccountRow | null> {
    return one(
      AccountRow,
      db.prepare("SELECT * FROM accounts WHERE id = ?").bind(id),
    );
  }

  async function mintDevice(accountId: string, name: string) {
    const token = deviceToken();
    const id = newId();
    const now = clock.now();
    await db
      .prepare(
        "INSERT INTO devices (id, account_id, token_hash, name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(id, accountId, await sha256(token), name, now, now)
      .run();
    return { token, device: { id, name } };
  }

  async function authenticate(request: Request): Promise<Session> {
    const header = request.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) throw new HttpError(401, "signed_out", "Sign in to Pond Sync.");
    const row = await one(
      SessionRow,
      db
        .prepare(
          "SELECT a.*, d.id AS device_id, d.last_seen_at FROM devices d LEFT JOIN accounts a ON a.id = d.account_id WHERE d.token_hash = ?",
        )
        .bind(await sha256(token)),
    );
    if (!row)
      throw new HttpError(
        401,
        "signed_out",
        "This device was signed out. Sign in again.",
      );
    if (row.id === null)
      throw new HttpError(401, "signed_out", "This account no longer exists.");
    const { device_id: deviceId, last_seen_at: lastSeenAt, ...account } = row;
    const now = clock.now();
    if (now - lastSeenAt > SEEN_EVERY) {
      await db
        .prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?")
        .bind(now, deviceId)
        .run();
    }
    return { account, deviceId };
  }

  // Sign-in ----------------------------------------------------------------------------------

  async function startSignIn(request: Request): Promise<Response> {
    const { email } = await readJson(request, z.object({ email: emailField }));
    const now = clock.now();
    const previous = await one(
      CreatedRow,
      db
        .prepare("SELECT created_at FROM login_codes WHERE email = ?")
        .bind(email),
    );
    if (previous && now - previous.created_at < CODE_RESEND_AFTER) {
      throw new HttpError(
        429,
        "too_soon",
        "A code is on its way. Wait 30 seconds before asking for another.",
      );
    }
    const code = signInCode();
    await db
      .prepare(
        "INSERT INTO login_codes (email, code_hash, created_at, expires_at, attempts) VALUES (?, ?, ?, ?, 0) ON CONFLICT (email) DO UPDATE SET code_hash = excluded.code_hash, created_at = excluded.created_at, expires_at = excluded.expires_at, attempts = 0",
      )
      .bind(email, await hashCode(email, code), now, now + CODE_LIFETIME)
      .run();
    await mail.sendCode(email, code);
    return new Response(null, { status: 204 });
  }

  /** Removes a code so it can't sign in again, or answers false when it's already gone. */
  async function spendCode(email: string, codeHash: string): Promise<boolean> {
    const removed = await db
      .prepare("DELETE FROM login_codes WHERE email = ? AND code_hash = ?")
      .bind(email, codeHash)
      .run();
    return removed.meta.changes > 0;
  }

  async function finishSignIn(request: Request): Promise<Response> {
    const input = await readJson(
      request,
      z.object({
        email: emailField,
        code: z
          .string()
          .trim()
          .regex(/^\d{6}$/, "Enter the 6-digit code."),
        device: deviceName,
      }),
    );
    const now = clock.now();
    const row = await one(
      CodeRow,
      db
        .prepare(
          "SELECT code_hash, expires_at FROM login_codes WHERE email = ?",
        )
        .bind(input.email),
    );
    if (!row || row.expires_at < now) {
      throw new HttpError(
        400,
        "code_expired",
        "That code has expired. Ask for a new one.",
      );
    }
    /** Counted before the code is compared, so guesses sent at the same moment can't pass the limit. */
    const counted = await db
      .prepare(
        "UPDATE login_codes SET attempts = attempts + 1 WHERE email = ? AND code_hash = ? AND attempts < ?",
      )
      .bind(input.email, row.code_hash, CODE_ATTEMPTS)
      .run();
    if (counted.meta.changes === 0) {
      await spendCode(input.email, row.code_hash);
      throw new HttpError(
        429,
        "too_many_attempts",
        "Too many wrong codes. Ask for a new one.",
      );
    }
    if (!sameText(row.code_hash, await hashCode(input.email, input.code))) {
      throw new HttpError(
        400,
        "code_wrong",
        "That code isn't right. Check the email and try again.",
      );
    }
    if (!(await spendCode(input.email, row.code_hash))) {
      throw new HttpError(
        400,
        "code_expired",
        "That code has expired. Ask for a new one.",
      );
    }

    let account = await one(
      AccountRow,
      db.prepare("SELECT * FROM accounts WHERE email = ?").bind(input.email),
    );
    if (!account) {
      const id = newId();
      await db
        .prepare(
          "INSERT INTO accounts (id, email, created_at, trial_ends_at, quota_bytes) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(
          id,
          input.email,
          now,
          now + config.trialDays * DAY,
          config.quotaBytes,
        )
        .run();
      account = await accountById(id);
    }
    if (!account)
      throw new HttpError(
        500,
        "server_error",
        "Couldn't create the account. Try again.",
      );
    const minted = await mintDevice(account.id, input.device);
    return json({
      ...minted,
      account: accountView(account, now, billing !== null),
    });
  }

  // Devices and the account ------------------------------------------------------------------

  async function addDevice(
    request: Request,
    session: Session,
  ): Promise<Response> {
    const { name } = await readJson(request, z.object({ name: deviceName }));
    return json(await mintDevice(session.account.id, name), 201);
  }

  async function listDevices(session: Session): Promise<Response> {
    const results = await many(
      DeviceListRow,
      db
        .prepare(
          "SELECT id, name, created_at, last_seen_at FROM devices WHERE account_id = ? ORDER BY created_at",
        )
        .bind(session.account.id),
    );
    return json({
      devices: results.map((device) => ({
        id: device.id,
        name: device.name,
        createdAt: new Date(device.created_at).toISOString(),
        lastSeenAt: new Date(device.last_seen_at).toISOString(),
        current: device.id === session.deviceId,
      })),
    });
  }

  async function removeDevice(session: Session, id: string): Promise<Response> {
    await db
      .prepare("DELETE FROM devices WHERE id = ? AND account_id = ?")
      .bind(id, session.account.id)
      .run();
    return new Response(null, { status: 204 });
  }

  async function deletePrefix(prefix: string): Promise<void> {
    let cursor: string | undefined;
    do {
      const page = await objects.list({ prefix, cursor, limit: LIST_PAGE });
      if (page.objects.length > 0)
        await objects.delete(page.objects.map((object) => object.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }

  async function deleteAccount(session: Session): Promise<Response> {
    const account = session.account;
    if (
      account.subscription_id &&
      billing &&
      account.subscription_status !== "canceled"
    ) {
      await billing.cancel(account.subscription_id);
    }
    await deletePrefix(`accounts/${account.id}/`);
    for (const table of ["libraries", "devices"]) {
      await db
        .prepare(`DELETE FROM ${table} WHERE account_id = ?`)
        .bind(account.id)
        .run();
    }
    await db
      .prepare("DELETE FROM accounts WHERE id = ?")
      .bind(account.id)
      .run();
    return new Response(null, { status: 204 });
  }

  // Billing ----------------------------------------------------------------------------------

  function requireBilling(): Billing {
    if (!billing)
      throw new HttpError(
        503,
        "billing_unavailable",
        "This server doesn't take payments.",
      );
    return billing;
  }

  async function startCheckout(session: Session): Promise<Response> {
    const provider = requireBilling();
    const status = planStatus(session.account, clock.now(), true);
    if (status === "active" || status === "past_due") {
      throw new HttpError(
        409,
        "already_subscribed",
        "This account already has Pond Sync.",
      );
    }
    const url = await provider.checkout({
      accountId: session.account.id,
      email: session.account.email,
      customer: session.account.stripe_customer,
      successUrl: `${config.publicUrl}/billing/done`,
      cancelUrl: `${config.publicUrl}/billing/canceled`,
    });
    return json({ url });
  }

  async function openPortal(session: Session): Promise<Response> {
    const provider = requireBilling();
    if (!session.account.stripe_customer) {
      throw new HttpError(
        409,
        "no_subscription",
        "This account has no plan to manage yet.",
      );
    }
    const url = await provider.portal({
      customer: session.account.stripe_customer,
      returnUrl: `${config.publicUrl}/billing/done`,
    });
    return json({ url });
  }

  async function billingWebhook(request: Request): Promise<Response> {
    const provider = requireBilling();
    const body = await request.text();
    const event = await provider.verify(
      body,
      request.headers.get("stripe-signature"),
      clock.now(),
    );
    if (!event)
      throw new HttpError(400, "bad_signature", "The signature doesn't match.");
    const seen = await one(
      IdRow,
      db.prepare("SELECT id FROM billing_events WHERE id = ?").bind(event.id),
    );
    if (seen) return json({ received: true });

    const update = await accountUpdate(event);
    /** Saved together, so an event whose update fails is applied when Stripe sends it again. */
    await db.batch([
      ...(update ? [update] : []),
      db
        .prepare(
          "INSERT INTO billing_events (id, received_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING",
        )
        .bind(event.id, clock.now()),
    ]);
    return json({ received: true });
  }

  /** What a Stripe event changes on its account, or null when it changes nothing. */
  async function accountUpdate(
    event: BillingEvent,
  ): Promise<SqlStatement | null> {
    if (event.type === "checkout.session.completed") {
      const session = CheckoutSession.safeParse(event.object);
      const accountId = session.success
        ? session.data.client_reference_id
        : null;
      const customer = session.success ? session.data.customer : null;
      if (session.success && accountId && customer) {
        return db
          .prepare(
            "UPDATE accounts SET stripe_customer = ?, subscription_id = COALESCE(?, subscription_id), subscription_status = CASE WHEN ? = 'paid' AND billing_event_at <= ? THEN 'active' ELSE subscription_status END WHERE id = ?",
          )
          .bind(
            customer,
            session.data.subscription ?? null,
            session.data.payment_status ?? "",
            event.created,
            accountId,
          );
      }
    } else if (event.type.startsWith("customer.subscription.")) {
      const parsed = Subscription.safeParse(event.object);
      if (!parsed.success) return null;
      const subscription = parsed.data;
      const customer = subscription.customer ?? null;
      let accountId = subscription.metadata?.["account"] ?? null;
      if (!accountId && customer) {
        const owner = await one(
          IdRow,
          db
            .prepare("SELECT id FROM accounts WHERE stripe_customer = ?")
            .bind(customer),
        );
        accountId = owner?.id ?? null;
      }
      if (accountId) {
        const status =
          event.type === "customer.subscription.deleted"
            ? "canceled"
            : (subscription.status ?? "");
        return db
          .prepare(
            "UPDATE accounts SET stripe_customer = COALESCE(?, stripe_customer), subscription_id = ?, subscription_status = ?, renews_at = ?, billing_event_at = ? WHERE id = ? AND billing_event_at <= ?",
          )
          .bind(
            customer,
            subscription.id,
            status,
            periodEnd(subscription),
            event.created,
            accountId,
            event.created,
          );
      }
    }
    return null;
  }

  // Storage ----------------------------------------------------------------------------------

  async function listLibraries(session: Session): Promise<Response> {
    const results = await many(
      LibraryRow,
      db
        .prepare(
          "SELECT library_id, created_at, updated_at, used_bytes FROM libraries WHERE account_id = ? ORDER BY updated_at DESC",
        )
        .bind(session.account.id),
    );
    return json({
      libraries: results.map((library) => ({
        id: library.library_id,
        createdAt: new Date(library.created_at).toISOString(),
        updatedAt: new Date(library.updated_at).toISOString(),
        usedBytes: library.used_bytes,
      })),
    });
  }

  async function deleteLibrary(
    session: Session,
    libraryId: string,
  ): Promise<Response> {
    checkLibrary(libraryId);
    const library = await one(
      UsedRow,
      db
        .prepare(
          "SELECT used_bytes FROM libraries WHERE account_id = ? AND library_id = ?",
        )
        .bind(session.account.id, libraryId),
    );
    await deletePrefix(objectKey(session.account.id, libraryId));
    if (library) {
      await db
        .prepare(
          "DELETE FROM libraries WHERE account_id = ? AND library_id = ?",
        )
        .bind(session.account.id, libraryId)
        .run();
      await db
        .prepare(
          "UPDATE accounts SET used_bytes = MAX(0, used_bytes - ?) WHERE id = ?",
        )
        .bind(library.used_bytes, session.account.id)
        .run();
    }
    return new Response(null, { status: 204 });
  }

  async function readObject(
    session: Session,
    libraryId: string,
    key: string,
    head: boolean,
  ): Promise<Response> {
    checkLibrary(libraryId);
    checkKey(key);
    const full = objectKey(session.account.id, libraryId, key);
    if (head) {
      const found = await objects.head(full);
      return new Response(null, {
        status: found ? 200 : 404,
        headers: found ? { "content-length": String(found.size) } : {},
      });
    }
    const found = await objects.get(full);
    if (!found)
      return json(
        { error: "not_found", message: "No object at that key." },
        404,
      );
    return new Response(await found.arrayBuffer(), {
      headers: {
        "content-type": "application/octet-stream",
        "cache-control": "no-store",
      },
    });
  }

  async function writeObject(
    request: Request,
    session: Session,
    libraryId: string,
    key: string,
  ): Promise<Response> {
    checkLibrary(libraryId);
    checkKey(key);
    const now = clock.now();
    if (!canWrite(session.account, now)) {
      throw new HttpError(
        402,
        "plan_required",
        "Your Pond Sync trial has ended. Subscribe to keep syncing.",
      );
    }
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > MAX_OBJECT_BYTES)
      throw new HttpError(413, "too_large", "That object is too large.");
    const body = new Uint8Array(await request.arrayBuffer());
    if (body.byteLength > MAX_OBJECT_BYTES)
      throw new HttpError(413, "too_large", "That object is too large.");

    const full = objectKey(session.account.id, libraryId, key);
    for (let attempt = 0; attempt < WRITE_TRIES; attempt += 1) {
      const previous = await objects.head(full);
      const delta = body.byteLength - (previous?.size ?? 0);
      const reserved = await db
        .prepare(
          "UPDATE accounts SET used_bytes = used_bytes + ?1 WHERE id = ?2 AND (?1 <= 0 OR used_bytes + ?1 <= quota_bytes)",
        )
        .bind(delta, session.account.id)
        .run();
      if (reserved.meta.changes === 0) {
        throw new HttpError(
          413,
          "quota_exceeded",
          "Your Pond Sync storage is full. Remove Saves or ask for more space.",
        );
      }
      const release = () =>
        db
          .prepare(
            "UPDATE accounts SET used_bytes = used_bytes - ? WHERE id = ?",
          )
          .bind(delta, session.account.id)
          .run();
      let stored: StoredObject | null;
      try {
        /** Only over the object `delta` was worked out from, or two devices are both charged for one object. */
        stored = await objects.put(full, body, {
          onlyIf: previous
            ? { etagMatches: previous.etag }
            : { etagDoesNotMatch: "*" },
        });
      } catch (error) {
        await release();
        throw error;
      }
      if (!stored) {
        await release();
        continue;
      }
      await db
        .prepare(
          "INSERT INTO libraries (account_id, library_id, created_at, updated_at, used_bytes) VALUES (?1, ?2, ?3, ?3, ?4) ON CONFLICT (account_id, library_id) DO UPDATE SET updated_at = ?3, used_bytes = used_bytes + ?4",
        )
        .bind(session.account.id, libraryId, now, delta)
        .run();
      return new Response(null, { status: 204 });
    }
    throw new HttpError(
      503,
      "busy",
      "Another device is saving the same file. Try again.",
    );
  }

  async function listFolders(
    session: Session,
    libraryId: string,
    prefix: string,
  ): Promise<Response> {
    checkLibrary(libraryId);
    if (prefix !== "") {
      if (!prefix.endsWith("/"))
        throw new HttpError(400, "bad_key", "A folder prefix ends in /.");
      checkKey(prefix.slice(0, -1));
    }
    const base = objectKey(session.account.id, libraryId, prefix);
    const folders: Array<string> = [];
    let cursor: string | undefined;
    do {
      const page = await objects.list({
        prefix: base,
        delimiter: "/",
        cursor,
        limit: LIST_PAGE,
      });
      for (const found of page.delimitedPrefixes) {
        const name = found.slice(base.length).replace(/\/$/, "");
        if (name) folders.push(name);
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return json({ folders: folders.sort() });
  }

  // Routing ----------------------------------------------------------------------------------

  async function route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method;

    if (path === "/" && method === "GET")
      return json({ service: "pond-sync", version: 1 });
    if (path === "/billing/done" && method === "GET") {
      return new Response(
        DONE_PAGE(
          "You're All Set",
          "Pond Sync is ready. You can close this tab and go back to Pond.",
        ),
        {
          headers: { "content-type": "text/html; charset=utf-8" },
        },
      );
    }
    if (path === "/billing/canceled" && method === "GET") {
      return new Response(
        DONE_PAGE(
          "Nothing Changed",
          "You weren't charged. You can close this tab and go back to Pond.",
        ),
        {
          headers: { "content-type": "text/html; charset=utf-8" },
        },
      );
    }
    if (path === "/v1/auth/code" && method === "POST")
      return startSignIn(request);
    if (path === "/v1/auth/token" && method === "POST")
      return finishSignIn(request);
    if (path === "/v1/billing/webhook" && method === "POST")
      return billingWebhook(request);

    const session = await authenticate(request);
    if (path === "/v1/account" && method === "GET")
      return json(accountView(session.account, clock.now(), billing !== null));
    if (path === "/v1/account" && method === "DELETE")
      return deleteAccount(session);
    if (path === "/v1/session" && method === "DELETE")
      return removeDevice(session, session.deviceId);
    if (path === "/v1/devices" && method === "GET") return listDevices(session);
    if (path === "/v1/devices" && method === "POST")
      return addDevice(request, session);
    if (path === "/v1/billing/checkout" && method === "POST")
      return startCheckout(session);
    if (path === "/v1/billing/portal" && method === "POST")
      return openPortal(session);
    if (path === "/v1/libraries" && method === "GET")
      return listLibraries(session);

    const device = /^\/v1\/devices\/([0-9a-f]{32})$/.exec(path);
    if (device?.[1] && method === "DELETE")
      return removeDevice(session, device[1]);

    const library =
      /^\/v1\/libraries\/([^/]+)(?:\/(objects|folders)(?:\/(.+))?)?$/.exec(
        url.pathname,
      );
    if (library?.[1]) {
      const libraryId = decodeURIComponent(library[1]);
      const kind = library[2];
      if (!kind && method === "DELETE")
        return deleteLibrary(session, libraryId);
      if (kind === "folders" && method === "GET")
        return listFolders(
          session,
          libraryId,
          url.searchParams.get("prefix") ?? "",
        );
      if (kind === "objects" && library[3]) {
        const key = library[3].split("/").map(decodeURIComponent).join("/");
        if (method === "GET") return readObject(session, libraryId, key, false);
        if (method === "HEAD") return readObject(session, libraryId, key, true);
        if (method === "PUT")
          return writeObject(request, session, libraryId, key);
      }
    }
    throw new HttpError(404, "not_found", "There's nothing here.");
  }

  return {
    async fetch(request: Request): Promise<Response> {
      try {
        return await route(request);
      } catch (error) {
        if (error instanceof HttpError) return failure(error);
        if (error instanceof BillingError) {
          return failure(
            new HttpError(
              502,
              "billing_failed",
              "The payment provider didn't answer. Try again.",
            ),
          );
        }
        // oxlint-disable-next-line no-console -- Workers and the self-hosted server both send console output to their logs
        console.error(error);
        return failure(
          new HttpError(
            500,
            "server_error",
            "Something went wrong on the server. Try again.",
          ),
        );
      }
    },
  };
}
