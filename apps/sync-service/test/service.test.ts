import { createPondSyncClient, PondSyncError } from "@pond/sync";
import { describe, expect, it } from "vitest";
import { DAY, harness, URL_BASE } from "./harness";

async function errorOf(promise: Promise<unknown>): Promise<PondSyncError> {
  const error = await promise.then(
    () => null,
    (cause: unknown) => cause,
  );
  if (!(error instanceof PondSyncError))
    throw new Error(`Expected a PondSyncError, got ${String(error)}`);
  return error;
}

const HOUR = 60 * 60 * 1000;
const bytes = (text: string) => new TextEncoder().encode(text);

describe("signing in", () => {
  it("emails a code and trades it for a device token", async () => {
    const server = harness();
    const { account, token, client } = await server.signIn("Fish@Example.com ");
    expect(token).toMatch(/^ps_/);
    expect(account.email).toBe("fish@example.com");
    expect(account.plan).toMatchObject({
      status: "trial",
      canWrite: true,
      manageable: false,
    });
    expect((await client.account()).id).toBe(account.id);
  });

  it("refuses a wrong code, then locks the code after five tries", async () => {
    const server = harness();
    const client = createPondSyncClient({ url: URL_BASE, fetch: server.fetch });
    await client.requestCode("fish@example.com");
    const right = server.codes.at(-1)?.code ?? "";
    const wrong = right === "000000" ? "111111" : "000000";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(
        (await errorOf(client.signIn("fish@example.com", wrong, "Mac"))).code,
      ).toBe("code_wrong");
    }
    expect(
      (await errorOf(client.signIn("fish@example.com", right, "Mac"))).code,
    ).toBe("too_many_attempts");
    expect(
      (await errorOf(client.signIn("fish@example.com", right, "Mac"))).code,
    ).toBe("code_expired");
  });

  it("checks at most five codes sent at the same moment", async () => {
    const server = harness();
    const client = createPondSyncClient({ url: URL_BASE, fetch: server.fetch });
    await client.requestCode("fish@example.com");
    const right = Number(server.codes.at(-1)?.code);
    const errors = await Promise.all(
      Array.from({ length: 40 }, (_, index) => {
        const wrong = String((right + 1 + index) % 1_000_000).padStart(6, "0");
        return errorOf(client.signIn("fish@example.com", wrong, "Mac"));
      }),
    );
    const checked = errors.filter((error) => error.code === "code_wrong");
    expect(checked).toHaveLength(5);
  });

  it("signs in once when a code is sent twice at the same moment", async () => {
    const server = harness();
    const client = createPondSyncClient({ url: URL_BASE, fetch: server.fetch });
    await client.requestCode("fish@example.com");
    const code = server.codes.at(-1)?.code ?? "";
    const tries = await Promise.allSettled([
      client.signIn("fish@example.com", code, "Mac"),
      client.signIn("fish@example.com", code, "Mac"),
    ]);
    expect(tries.map((attempt) => attempt.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
  });

  it("expires codes after ten minutes and spaces out new ones", async () => {
    const server = harness();
    const client = createPondSyncClient({ url: URL_BASE, fetch: server.fetch });
    await client.requestCode("fish@example.com");
    expect((await errorOf(client.requestCode("fish@example.com"))).code).toBe(
      "too_soon",
    );
    const code = server.codes.at(-1)?.code ?? "";
    server.clock.time += 11 * 60 * 1000;
    expect(
      (await errorOf(client.signIn("fish@example.com", code, "Mac"))).code,
    ).toBe("code_expired");
  });

  it("signs the same person into one account from every device", async () => {
    const server = harness();
    const mac = await server.signIn("fish@example.com", "Mac");
    const phone = await server.signIn("fish@example.com", "iPhone");
    expect(phone.account.id).toBe(mac.account.id);
    const devices = await phone.client.devices();
    expect(devices.map((device) => [device.name, device.current])).toEqual([
      ["Mac", false],
      ["iPhone", true],
    ]);
  });

  it("refuses a malformed email", async () => {
    const server = harness();
    const client = createPondSyncClient({ url: URL_BASE, fetch: server.fetch });
    const error = await errorOf(client.requestCode("not an email"));
    expect(error.code).toBe("bad_request");
    expect(error.message).toBe("Enter an email address like name@example.com.");
  });
});

describe("devices", () => {
  it("mints a token for a paired device and signs devices out", async () => {
    const server = harness();
    const mac = await server.signIn();
    const paired = await mac.client.addDevice("iPhone");
    const phone = createPondSyncClient({
      url: URL_BASE,
      fetch: server.fetch,
      token: paired.token,
    });
    expect((await phone.account()).id).toBe(mac.account.id);

    await mac.client.removeDevice(paired.device.id);
    expect((await errorOf(phone.account())).code).toBe("signed_out");

    await mac.client.signOut();
    expect((await errorOf(mac.client.account())).code).toBe("signed_out");
  });

  it("refuses requests with no token", async () => {
    const server = harness();
    const client = createPondSyncClient({ url: URL_BASE, fetch: server.fetch });
    expect((await errorOf(client.account())).status).toBe(401);
  });

  it("keeps the device's id apart from its account's", async () => {
    const server = harness();
    const { account, device, client } = await server.signIn();
    expect(device.id).not.toBe(account.id);
    expect((await client.account()).id).toBe(account.id);
    expect(await client.devices()).toMatchObject([
      { id: device.id, current: true },
    ]);
  });

  it("says whether the device or its account is gone", async () => {
    const server = harness();
    const mac = await server.signIn("fish@example.com", "Mac");
    const phone = await server.signIn("fish@example.com", "iPhone");
    await mac.client.removeDevice(phone.device.id);
    expect(await errorOf(phone.client.account())).toMatchObject({
      status: 401,
      code: "signed_out",
      message: "This device was signed out. Sign in again.",
    });

    /** Deleting an account takes its devices along, so this leaves one behind on purpose. */
    await server.db.prepare("PRAGMA foreign_keys = OFF").run();
    await server.db
      .prepare("DELETE FROM accounts WHERE id = ?")
      .bind(mac.account.id)
      .run();
    expect(await errorOf(mac.client.account())).toMatchObject({
      status: 401,
      code: "signed_out",
      message: "This account no longer exists.",
    });
  });

  it("updates when the calling device was last seen, at most once an hour", async () => {
    const server = harness();
    const mac = await server.signIn("fish@example.com", "Mac");
    const phone = await server.signIn("fish@example.com", "iPhone");
    const lastSeen = async (id: string) =>
      (
        await server.db
          .prepare("SELECT last_seen_at FROM devices WHERE id = ?")
          .bind(id)
          .first()
      )?.["last_seen_at"];
    const phoneSeen = await lastSeen(phone.device.id);

    server.clock.time += 2 * HOUR;
    const seen = server.clock.time;
    await mac.client.account();
    expect(await lastSeen(mac.device.id)).toBe(seen);
    expect(await lastSeen(phone.device.id)).toBe(phoneSeen);

    server.clock.time += HOUR;
    await mac.client.account();
    expect(await lastSeen(mac.device.id)).toBe(seen);
  });

  it("looks up the device and its account in one database trip", async () => {
    const server = harness();
    const library = (await server.signIn()).store("library-1");
    const { prepare } = server.db;
    let trips = 0;
    server.db.prepare = (sql) => {
      trips += 1;
      return prepare(sql);
    };
    await library.put("v1/a", bytes("x"));
    /** The session, the space it reserves and the Library's size. */
    expect(trips).toBe(3);

    trips = 0;
    await library.get("v1/a");
    expect(trips).toBe(1);
  });
});

describe("storage", () => {
  for (const kind of ["memory", "folder"] as const) {
    it(`stores, reads and lists a Library's objects (${kind})`, async () => {
      const server = harness({ objects: kind });
      const { store, client } = await server.signIn();
      const library = store("library-1");
      expect(await library.get("v1/library.json")).toBeNull();
      expect(await library.exists("v1/library.json")).toBe(false);

      await library.put("v1/library.json", bytes("{}"));
      await library.put("v1/devices/aaa/head", bytes("head-a"));
      await library.put("v1/devices/bbb/log/1", bytes("log-b"));

      expect(
        new TextDecoder().decode(
          (await library.get("v1/devices/aaa/head")) ?? new Uint8Array(),
        ),
      ).toBe("head-a");
      expect(await library.exists("v1/library.json")).toBe(true);
      expect(await library.listFolders("v1/devices/")).toEqual(["aaa", "bbb"]);
      expect(await library.listFolders("v1/nothing/")).toEqual([]);

      const [listed] = await client.libraries();
      expect(listed).toMatchObject({ id: "library-1", usedBytes: 2 + 6 + 5 });
      expect((await client.account()).usage.usedBytes).toBe(13);
    });
  }

  it("counts an overwrite by the change in size", async () => {
    const server = harness();
    const { store, client } = await server.signIn();
    const library = store("library-1");
    await library.put("v1/devices/aaa/head", bytes("0123456789"));
    await library.put("v1/devices/aaa/head", bytes("0123"));
    expect((await client.account()).usage.usedBytes).toBe(4);
  });

  it("keeps each account's Libraries apart", async () => {
    const server = harness();
    const fish = await server.signIn("fish@example.com");
    const frog = await server.signIn("frog@example.com");
    await fish.store("library-1").put("v1/library.json", bytes("fish"));
    expect(await frog.store("library-1").get("v1/library.json")).toBeNull();
    expect(await frog.store("library-1").listFolders("v1/")).toEqual([]);
    expect(await frog.client.libraries()).toEqual([]);
  });

  it("refuses keys outside the Library", async () => {
    const server = harness();
    const { store, token } = await server.signIn();
    for (const key of [
      "../other/x",
      "v1/../x",
      "v1/.hidden",
      "/v1/x",
      "v1//x",
    ]) {
      expect(
        (await errorOf(store("library-1").put(key, bytes("x")))).code,
      ).toBe("bad_key");
    }
    expect(server.stored.size).toBe(0);
    const raw = await server.app.fetch(
      new Request(
        "https://sync.test/v1/libraries/library-1/objects/v1/%2Ehidden",
        {
          method: "PUT",
          headers: { authorization: `Bearer ${token}` },
          body: "x",
        },
      ),
    );
    expect(raw.status).toBe(400);
    expect((await errorOf(store("bad id!").get("v1/x"))).code).toBe(
      "bad_library",
    );
  });

  it("stops writes at the quota and frees space when a Library is deleted", async () => {
    const server = harness({ quotaBytes: 10 });
    const { store, client } = await server.signIn();
    const library = store("library-1");
    await library.put("v1/a", bytes("12345678"));
    const error = await errorOf(library.put("v1/b", bytes("123")));
    expect(error.code).toBe("quota_exceeded");
    expect((await client.account()).usage.usedBytes).toBe(8);

    await client.deleteLibrary("library-1");
    expect((await client.account()).usage.usedBytes).toBe(0);
    expect(await library.get("v1/a")).toBeNull();
    await library.put("v1/b", bytes("123"));
  });

  it.each(["memory", "folder"] as const)(
    "charges an object two devices upload at once a single time, in %s storage",
    async (kind) => {
      const server = harness({ objects: kind });
      const { store, client } = await server.signIn();
      const library = store("library-1");
      const { head } = server.objects;
      /** Answers neither upload until both have looked, so both see an empty key. */
      const waiting: Array<() => void> = [];
      server.objects.head = async (key) => {
        const found = await head(key);
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
          if (waiting.length >= 2) for (const answer of waiting) answer();
        });
        return found;
      };
      await Promise.all([
        library.put("v1/a", new Uint8Array(1000)),
        library.put("v1/a", new Uint8Array(1000)),
      ]);
      expect((await client.account()).usage.usedBytes).toBe(1000);

      server.objects.head = head;
      await library.put("v1/a", new Uint8Array(400));
      expect((await client.account()).usage.usedBytes).toBe(400);
      await client.deleteLibrary("library-1");
      expect((await client.account()).usage.usedBytes).toBe(0);
    },
  );

  it("frees the space it held when an object keeps changing underneath a write", async () => {
    const server = harness();
    const { store, client } = await server.signIn();
    server.objects.put = async () => null;
    expect(
      (await errorOf(store("library-1").put("v1/a", bytes("x")))).code,
    ).toBe("busy");
    expect((await client.account()).usage.usedBytes).toBe(0);
  });

  it("stops writes when the trial ends, and keeps reads working", async () => {
    const server = harness();
    const { store, client } = await server.signIn();
    await store("library-1").put("v1/a", bytes("kept"));
    server.clock.time += 15 * DAY;
    const account = await client.account();
    expect(account.plan).toMatchObject({ status: "expired", canWrite: false });
    expect(
      (await errorOf(store("library-1").put("v1/b", bytes("x")))).code,
    ).toBe("plan_required");
    expect(
      new TextDecoder().decode(
        (await store("library-1").get("v1/a")) ?? new Uint8Array(),
      ),
    ).toBe("kept");
  });
});

describe("billing", () => {
  it("opens Stripe Checkout for the account", async () => {
    const server = harness();
    const { client, account } = await server.signIn();
    expect(await client.checkoutUrl()).toBe(
      "https://checkout.stripe.test/session",
    );
    const call = server.stripeCalls.at(-1);
    expect(call?.path).toBe("checkout/sessions");
    expect(call?.form.get("client_reference_id")).toBe(account.id);
    expect(call?.form.get("customer_email")).toBe("fish@example.com");
    expect(call?.form.get("line_items[0][price]")).toBe("price_sync");
    expect(call?.form.get("success_url")).toBe(`${URL_BASE}/billing/done`);
  });

  it("turns writing back on when a subscription starts, and off when it ends", async () => {
    const server = harness();
    const { client, account, store } = await server.signIn();
    server.clock.time += 15 * DAY;
    expect((await client.account()).plan.canWrite).toBe(false);

    const completed = await server.webhook({
      id: "evt_1",
      type: "checkout.session.completed",
      object: {
        client_reference_id: account.id,
        customer: "cus_1",
        subscription: "sub_1",
        payment_status: "paid",
      },
    });
    expect(completed.status).toBe(200);
    const renews = Math.floor(server.clock.time / 1000) + 30 * 86_400;
    await server.webhook({
      id: "evt_2",
      type: "customer.subscription.updated",
      object: {
        id: "sub_1",
        customer: "cus_1",
        status: "active",
        metadata: { account: account.id },
        items: { data: [{ current_period_end: renews }] },
      },
    });
    const active = await client.account();
    expect(active.plan).toMatchObject({
      status: "active",
      canWrite: true,
      manageable: true,
    });
    expect(active.plan.renewsAt).toBe(new Date(renews * 1000).toISOString());
    await store("library-1").put("v1/a", bytes("x"));
    expect((await errorOf(client.checkoutUrl())).code).toBe(
      "already_subscribed",
    );
    expect(await client.portalUrl()).toBe("https://billing.stripe.test/portal");

    await server.webhook({
      id: "evt_3",
      type: "customer.subscription.deleted",
      object: { id: "sub_1", customer: "cus_1", status: "canceled" },
    });
    expect((await client.account()).plan).toMatchObject({
      status: "expired",
      canWrite: false,
    });
  });

  it("skips repeated and late events", async () => {
    const server = harness();
    const { client, account } = await server.signIn();
    const created = Math.floor(server.clock.time / 1000);
    const update = (id: string, status: string, at: number) =>
      server.webhook({
        id,
        type: "customer.subscription.updated",
        created: at,
        object: {
          id: "sub_1",
          customer: "cus_1",
          status,
          metadata: { account: account.id },
        },
      });
    await update("evt_new", "active", created + 10);
    await update("evt_old", "canceled", created);
    await update("evt_new", "canceled", created + 10);
    expect((await client.account()).plan.status).toBe("active");
  });

  it("applies an event Stripe sends again after the database failed", async () => {
    const server = harness();
    const { client, account } = await server.signIn();
    const send = () =>
      server.webhook({
        id: "evt_1",
        type: "customer.subscription.created",
        object: {
          id: "sub_1",
          customer: "cus_1",
          status: "active",
          metadata: { account: account.id },
        },
      });
    await server.db
      .prepare(
        "CREATE TRIGGER overloaded BEFORE UPDATE OF subscription_status ON accounts BEGIN SELECT RAISE(ABORT, 'overloaded'); END",
      )
      .run();
    expect((await send()).status).toBe(500);
    await server.db.prepare("DROP TRIGGER overloaded").run();
    expect((await send()).status).toBe(200);
    expect((await client.account()).plan.status).toBe("active");
  });

  it("refuses a webhook that isn't signed by Stripe", async () => {
    const server = harness();
    const response = await server.webhook(
      { id: "evt_x", type: "customer.subscription.updated", object: {} },
      "whsec_wrong",
    );
    expect(response.status).toBe(400);
  });

  it("reports a plain active plan on a server with no billing", async () => {
    const server = harness({ unbilled: true });
    const { account, client } = await server.signIn("fish@example.com");
    expect(account.plan).toMatchObject({
      status: "active",
      canWrite: true,
      manageable: false,
    });
    await expect(client.checkoutUrl()).rejects.toMatchObject({
      code: "billing_unavailable",
    });
  });

  it("cancels the plan and removes everything when the account is deleted", async () => {
    const server = harness();
    const { client, account, store } = await server.signIn();
    await server.webhook({
      id: "evt_1",
      type: "customer.subscription.created",
      object: {
        id: "sub_1",
        customer: "cus_1",
        status: "active",
        metadata: { account: account.id },
      },
    });
    await store("library-1").put("v1/a", bytes("x"));
    await client.deleteAccount();
    expect(server.stripeCalls.at(-1)).toMatchObject({
      method: "DELETE",
      path: "subscriptions/sub_1",
    });
    expect((await errorOf(client.account())).code).toBe("signed_out");
    const again = await server.signIn();
    expect(again.account.id).not.toBe(account.id);
    expect(await again.store("library-1").get("v1/a")).toBeNull();
  });
});
