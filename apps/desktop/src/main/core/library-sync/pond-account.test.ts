import { describe, expect, it } from "vitest";
import { createPondAccount } from "./pond-account";

const SERVER = "https://sync.test";

const ACCOUNT = {
  id: "account-1",
  email: "fish@example.com",
  plan: {
    status: "trial",
    canWrite: true,
    trialEndsAt: "2026-12-28T00:00:00.000Z",
    renewsAt: null,
    manageable: false,
  },
  usage: { usedBytes: 2048, quotaBytes: 4096 },
};

interface Call {
  method: string;
  path: string;
  authorization: string | null;
}

function reply(status: number, json: string): Response {
  return new Response(json, {
    status,
    headers: { "content-type": "application/json" },
  });
}

const error = (code: string) =>
  JSON.stringify({ error: code, message: "Pond Sync refused it." });

/** A Pond Sync server that knows one code and one token, and records each request. */
function fakeServer() {
  const calls: Array<Call> = [];
  let revoked = false;
  const send = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const call = {
      method: init?.method ?? "GET",
      path: url.pathname + url.search,
      authorization: headers.get("authorization"),
    };
    calls.push(call);
    const body = String(init?.body ?? "{}");
    const authorized = call.authorization === "Bearer ps_token" && !revoked;
    switch (`${call.method} ${url.pathname}`) {
      case "POST /v1/auth/code":
        return body.includes("@")
          ? reply(200, JSON.stringify({ sent: true }))
          : reply(400, error("bad_request"));
      case "POST /v1/auth/token":
        return body.includes('"123456"')
          ? reply(
              200,
              JSON.stringify({
                token: "ps_token",
                device: { id: "device-1", name: "Mac" },
                account: ACCOUNT,
              }),
            )
          : reply(400, error("code_wrong"));
      case "GET /v1/account":
        return authorized
          ? reply(200, JSON.stringify(ACCOUNT))
          : reply(401, error("signed_out"));
      case "DELETE /v1/session":
        return reply(200, JSON.stringify({ signedOut: true }));
      case "GET /v1/libraries/library-1/folders":
        return authorized
          ? reply(200, JSON.stringify({ folders: ["v1/"] }))
          : reply(401, error("signed_out"));
      default:
        return reply(404, error("not_found"));
    }
  };
  return {
    calls,
    send,
    revoke() {
      revoked = true;
    },
  };
}

function setup(address: string | null = SERVER) {
  const server = fakeServer();
  const secrets = new Map<string, string>();
  const account = createPondAccount({
    server: address,
    deviceName: "Mac",
    fetch: server.send,
    secrets: {
      getSecret: async (name) => secrets.get(name) ?? null,
      async setSecret(name, plain) {
        secrets.set(name, plain);
      },
      async deleteSecret(name) {
        secrets.delete(name);
      },
    },
  });
  return { server, secrets, account };
}

describe("Pond Sync account", () => {
  it("signs in with a code, keeps the token in the keychain and signs out", async () => {
    const { server, secrets, account } = setup();
    expect(await account.state()).toEqual({ signedIn: false, server: SERVER });
    expect(await account.requestCode("not an email")).toEqual({
      ok: false,
      reason: "bad_email",
    });
    expect(await account.requestCode("fish@example.com")).toEqual({ ok: true });
    expect(await account.signIn("fish@example.com", "000000")).toEqual({
      ok: false,
      reason: "code_wrong",
    });
    expect(await account.signIn("fish@example.com", "123 456")).toEqual({
      ok: true,
    });
    expect(JSON.parse(secrets.get("pond-sync") ?? "{}")).toEqual({
      server: SERVER,
      email: "fish@example.com",
      token: "ps_token",
    });
    expect(await account.state()).toMatchObject({
      signedIn: true,
      email: "fish@example.com",
      account: { usedBytes: 2048, quotaBytes: 4096, plan: { status: "trial" } },
      error: null,
    });

    await account.signOut();
    expect(secrets.has("pond-sync")).toBe(false);
    expect(server.calls.at(-1)).toEqual({
      method: "DELETE",
      path: "/v1/session",
      authorization: "Bearer ps_token",
    });
    expect(await account.state()).toEqual({ signedIn: false, server: SERVER });
  });

  it("sends nothing anywhere when there's no server", async () => {
    const { server, account } = setup(null);
    expect(await account.state()).toEqual({ signedIn: false, server: null });
    const refused = { ok: false, reason: "unreachable" };
    expect(await account.requestCode("fish@example.com")).toEqual(refused);
    expect(await account.signIn("fish@example.com", "123456")).toEqual(refused);
    expect(server.calls).toEqual([]);
  });

  it("forgets a token the server no longer accepts", async () => {
    const { server, secrets, account } = setup();
    await account.signIn("fish@example.com", "123456");
    server.revoke();
    expect(await account.state()).toEqual({ signedIn: false, server: SERVER });
    expect(secrets.has("pond-sync")).toBe(false);
  });

  it("reads a Library with the current token, and says to sign in without one", async () => {
    const { account } = setup();
    const store = account.storeFor("library-1");
    await expect(store.listFolders("")).rejects.toMatchObject({
      code: "signed_out",
    });
    await account.signIn("fish@example.com", "123456");
    expect(await store.listFolders("")).toEqual(["v1/"]);
  });
});
