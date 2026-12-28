import { expect, it } from "vitest";
import { createGoogleAuth, googleClientFromEnv } from "./google-auth";
import type { GoogleAuthPort } from "./google-auth";
import type { RemoteFetch } from "./types";

const SCOPE = "https://www.googleapis.com/auth/drive.readonly";

function setup(options: {
  /** What the person does on Google's page: the query sent back to Pond. */
  answer?: (auth: URL) => Record<string, string> | null;
  token?: (form: URLSearchParams) => Response;
  stored?: string | null;
  client?: boolean;
  timeoutMs?: number;
}) {
  let stored = options.stored ?? null;
  let clock = 1_000_000;
  const tokenCalls: Array<URLSearchParams> = [];
  const revoked: Array<string> = [];
  const pages: Array<string> = [];
  const opened: Array<string> = [];
  const firstOpened = Promise.withResolvers<void>();
  const revokedOnce = Promise.withResolvers<void>();
  const fetcher: RemoteFetch = async (url, init) => {
    const form = new URLSearchParams(init?.body ?? "");
    if (url.endsWith("/revoke")) {
      revoked.push(form.get("token") ?? "");
      revokedOnce.resolve();
      return new Response("{}");
    }
    tokenCalls.push(form);
    return (
      options.token?.(form) ??
      Response.json({
        access_token: `access-${tokenCalls.length}`,
        expires_in: 3600,
        refresh_token: "refresh",
        scope: SCOPE,
      })
    );
  };
  const port: GoogleAuthPort = {
    client: () =>
      options.client === false ? null : { id: "client-id", secret: "shh" },
    readTokens: async () => stored,
    async writeTokens(value) {
      stored = value;
    },
    async openExternal(url) {
      opened.push(url);
      firstOpened.resolve();
      const auth = new URL(url);
      const query = options.answer
        ? options.answer(auth)
        : { code: "the-code", state: auth.searchParams.get("state") ?? "" };
      if (!query) return;
      const back = new URL(auth.searchParams.get("redirect_uri") ?? "");
      back.search = new URLSearchParams(query).toString();
      pages.push(await (await fetch(back)).text());
    },
    donePage: (ok) => (ok ? "signed in" : "stopped"),
    fetch: fetcher,
    now: () => clock,
    timeoutMs: options.timeoutMs ?? 200,
  };
  return {
    auth: createGoogleAuth(port),
    tokenCalls,
    revoked,
    pages,
    opened,
    firstOpened: firstOpened.promise,
    revokedOnce: revokedOnce.promise,
    stored: () => stored,
    advance(ms: number) {
      clock += ms;
    },
  };
}

it("reads the Google sign-in a build was given", () => {
  expect(googleClientFromEnv({})).toBeNull();
  expect(googleClientFromEnv({ POND_GOOGLE_CLIENT_ID: " id " })).toEqual({
    id: "id",
    secret: null,
  });
});

it("signs in through the browser and keeps the tokens", async () => {
  let asked: URL | undefined;
  const { auth, tokenCalls, pages, stored } = setup({
    answer(url) {
      asked = url;
      return { code: "the-code", state: url.searchParams.get("state") ?? "" };
    },
  });

  expect(await auth.signedIn()).toBe(false);
  expect(await auth.signIn()).toEqual({ ok: true });

  expect(asked?.searchParams.get("scope")).toBe(SCOPE);
  expect(asked?.searchParams.get("code_challenge_method")).toBe("S256");
  expect(asked?.searchParams.get("redirect_uri")).toMatch(
    /^http:\/\/127\.0\.0\.1:\d+$/,
  );
  expect(pages).toEqual(["signed in"]);
  expect(tokenCalls[0]?.get("code")).toBe("the-code");
  expect(tokenCalls[0]?.get("code_verifier")).toMatch(/^[\w-]{43,}$/);
  expect(tokenCalls[0]?.get("client_secret")).toBe("shh");
  expect(JSON.parse(stored() ?? "{}")).toMatchObject({ refresh: "refresh" });
  expect(await auth.accessToken()).toBe("access-1");
});

it("stops when the person refuses, never answers, or the answer isn't Pond's", async () => {
  const refused = setup({
    answer: (url) => ({
      error: "access_denied",
      state: url.searchParams.get("state") ?? "",
    }),
  });
  expect(await refused.auth.signIn()).toEqual({
    ok: false,
    reason: "cancelled",
  });
  expect(refused.pages).toEqual(["stopped"]);

  const silent = setup({ answer: () => null });
  expect(await silent.auth.signIn()).toEqual({
    ok: false,
    reason: "cancelled",
  });

  const forged = setup({ answer: () => ({ code: "x", state: "not-pond" }) });
  expect(await forged.auth.signIn()).toEqual({
    ok: false,
    reason: "cancelled",
  });
  expect(forged.tokenCalls).toEqual([]);
});

it("doesn't count a sign-in that leaves out reading Drive", async () => {
  const { auth, stored } = setup({
    token: () =>
      Response.json({
        access_token: "a",
        refresh_token: "r",
        scope: "openid",
      }),
  });
  expect(await auth.signIn()).toEqual({ ok: false, reason: "failed" });
  expect(stored()).toBeNull();
});

it("can't sign in when the build has no Google sign-in", async () => {
  const { auth } = setup({ client: false });
  expect(auth.available()).toBe(false);
  expect(await auth.signIn()).toEqual({ ok: false, reason: "unavailable" });
});

it("renews a token that is about to expire", async () => {
  const { auth, tokenCalls, advance } = setup({});
  await auth.signIn();
  advance(3_600_000);

  expect(await auth.accessToken()).toBe("access-2");
  expect(tokenCalls[1]?.get("grant_type")).toBe("refresh_token");
  expect(tokenCalls[1]?.get("refresh_token")).toBe("refresh");
});

it("signs out here when Google has ended the sign-in", async () => {
  const { auth, stored } = setup({
    stored: JSON.stringify({ refresh: "old", access: null, expiresAt: 0 }),
    token: () => Response.json({ error: "invalid_grant" }, { status: 400 }),
  });

  await expect(auth.accessToken()).rejects.toMatchObject({
    problem: "signed-out",
  });
  expect(stored()).toBeNull();
});

it("forgets the sign-in and tells Google on sign-out", async () => {
  const { auth, revoked, revokedOnce, stored } = setup({});
  await auth.signIn();
  await auth.signOut();

  expect(stored()).toBeNull();
  await revokedOnce;
  expect(revoked).toEqual(["refresh"]);
  await expect(auth.accessToken()).rejects.toMatchObject({
    problem: "signed-out",
  });
});

it("does nothing on sign-out when nobody signed in", async () => {
  let writes = 0;
  const auth = createGoogleAuth({
    client: () => ({ id: "client-id", secret: null }),
    readTokens: async () => null,
    async writeTokens() {
      writes += 1;
    },
    async openExternal() {},
    donePage: () => "",
    fetch: async () => {
      throw new Error("No request is expected.");
    },
  });

  await auth.signOut();

  expect(writes).toBe(0);
});

it("opens Google's page again when sign-in is asked for a second time", async () => {
  /** The person closes the tab without answering. */
  const { auth, opened, firstOpened } = setup({
    answer: () => null,
    timeoutMs: 60_000,
  });

  const first = auth.signIn();
  await firstOpened;
  const second = auth.signIn();

  expect(opened).toEqual([opened[0], opened[0]]);
  auth.cancelSignIn();
  expect(await first).toEqual({ ok: false, reason: "cancelled" });
  expect(await second).toEqual({ ok: false, reason: "cancelled" });
});

it("starts a new sign-in after one was cancelled", async () => {
  let answering = false;
  const { auth, opened, firstOpened, stored } = setup({
    answer: (page) =>
      answering
        ? { code: "the-code", state: page.searchParams.get("state") ?? "" }
        : null,
    timeoutMs: 60_000,
  });

  const cancelled = auth.signIn();
  await firstOpened;
  auth.cancelSignIn();
  expect(await cancelled).toEqual({ ok: false, reason: "cancelled" });
  expect(stored()).toBeNull();

  answering = true;
  expect(await auth.signIn()).toEqual({ ok: true });
  expect(opened).toHaveLength(2);
  expect(opened[1]).not.toBe(opened[0]);
});
