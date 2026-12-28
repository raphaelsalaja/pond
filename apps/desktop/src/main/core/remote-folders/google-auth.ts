import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { z } from "zod";
import { RemoteFolderError, remoteParse, remoteRequest } from "./types";
import type { RemoteFetch } from "./types";

/**
 * Signing in to Google the way Google asks desktop apps to: the person agrees
 * in their own browser, which sends the answer to a port on this computer, with
 * PKCE so only this app can use it. Pond asks to read Drive files and nothing
 * else, and keeps the tokens on this computer.
 */

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
/** A token this close to expiring is renewed first. */
const EXPIRY_MARGIN_MS = 60_000;

export interface GoogleClient {
  id: string;
  /** Google gives desktop apps one and asks for it back, though it can't be kept secret. */
  secret: string | null;
}

/** The Google sign-in this build of Pond was given, or null when it has none. */
export function googleClientFromEnv(
  env: Record<string, string | undefined>,
): GoogleClient | null {
  const id = env["POND_GOOGLE_CLIENT_ID"]?.trim();
  if (!id) return null;
  return { id, secret: env["POND_GOOGLE_CLIENT_SECRET"]?.trim() || null };
}

const StoredTokens = z.object({
  refresh: z.string().min(1),
  access: z.string().nullable().catch(null),
  expiresAt: z.number().catch(0),
});
type StoredTokens = z.infer<typeof StoredTokens>;

const TokenAnswer = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().catch(3600),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().catch(""),
});

const ListeningAddress = z.object({ port: z.number() });

export interface GoogleAuthPort {
  client(): GoogleClient | null;
  readTokens(): Promise<string | null>;
  writeTokens(value: string | null): Promise<void>;
  openExternal(url: string): Promise<void>;
  /** What the browser tab says once the answer has arrived. */
  donePage(ok: boolean): string;
  fetch?: RemoteFetch;
  now?: () => number;
  timeoutMs?: number;
}

export type GoogleSignInResult =
  | { ok: true }
  | { ok: false; reason: "unavailable" | "cancelled" | "failed" };

function base64Url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

function form(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

export function createGoogleAuth(port: GoogleAuthPort) {
  const fetcher = port.fetch ?? fetch;
  const now = port.now ?? Date.now;
  let signingIn: Promise<GoogleSignInResult> | null = null;
  let renewing: Promise<string> | null = null;

  async function stored(): Promise<StoredTokens | null> {
    const raw = await port.readTokens();
    if (!raw) return null;
    try {
      return StoredTokens.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  async function exchange(
    client: GoogleClient,
    values: Record<string, string>,
  ): Promise<z.infer<typeof TokenAnswer> | null> {
    const fields = new URLSearchParams({ client_id: client.id, ...values });
    if (client.secret) fields.set("client_secret", client.secret);
    const response = await remoteRequest(fetcher, TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: fields.toString(),
    });
    if (response.status === 400 || response.status === 401) return null;
    if (!response.ok) throw new RemoteFolderError("unreachable");
    return remoteParse(response, TokenAnswer);
  }

  /** Waits for the browser to come back to a port on this computer with the answer. */
  function awaitAnswer(
    server: Server,
    state: string,
  ): Promise<{ code: string } | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => resolve(null),
        port.timeoutMs ?? SIGN_IN_TIMEOUT_MS,
      );
      server.on("request", (request, response) => {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        if (url.searchParams.get("state") !== state) {
          response.writeHead(400).end();
          return;
        }
        const code = url.searchParams.get("code");
        response
          .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
          .end(port.donePage(Boolean(code)));
        clearTimeout(timer);
        resolve(code ? { code } : null);
      });
    });
  }

  async function runSignIn(client: GoogleClient): Promise<GoogleSignInResult> {
    const server = createServer();
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = ListeningAddress.safeParse(server.address());
      if (!address.success) return { ok: false, reason: "failed" };
      const redirect = `http://127.0.0.1:${address.data.port}`;
      const verifier = base64Url(randomBytes(48));
      const state = base64Url(randomBytes(24));
      const answer = awaitAnswer(server, state);
      await port.openExternal(
        `${AUTH_URL}?${form({
          client_id: client.id,
          redirect_uri: redirect,
          response_type: "code",
          scope: SCOPE,
          code_challenge: base64Url(
            createHash("sha256").update(verifier).digest(),
          ),
          code_challenge_method: "S256",
          state,
          access_type: "offline",
          /** Asks every time, so Google always sends a token that lasts. */
          prompt: "consent",
        })}`,
      );
      const got = await answer;
      if (!got) return { ok: false, reason: "cancelled" };
      const tokens = await exchange(client, {
        code: got.code,
        code_verifier: verifier,
        redirect_uri: redirect,
        grant_type: "authorization_code",
      });
      /** The person can untick reading Drive on Google's page, which leaves nothing to use. */
      if (!tokens?.refresh_token || !tokens.scope.split(" ").includes(SCOPE)) {
        return { ok: false, reason: "failed" };
      }
      await port.writeTokens(
        JSON.stringify({
          refresh: tokens.refresh_token,
          access: tokens.access_token,
          expiresAt: now() + tokens.expires_in * 1000,
        } satisfies StoredTokens),
      );
      return { ok: true };
    } catch {
      return { ok: false, reason: "failed" };
    } finally {
      server.close();
      server.closeAllConnections();
    }
  }

  async function renew(): Promise<string> {
    const client = port.client();
    const tokens = await stored();
    if (!client || !tokens) throw new RemoteFolderError("signed-out");
    const answer = await exchange(client, {
      refresh_token: tokens.refresh,
      grant_type: "refresh_token",
    });
    if (!answer) {
      /** Google took the sign-in back: revoked, expired or the password changed. */
      await port.writeTokens(null);
      throw new RemoteFolderError("signed-out");
    }
    await port.writeTokens(
      JSON.stringify({
        refresh: answer.refresh_token ?? tokens.refresh,
        access: answer.access_token,
        expiresAt: now() + answer.expires_in * 1000,
      } satisfies StoredTokens),
    );
    return answer.access_token;
  }

  return {
    available(): boolean {
      return port.client() !== null;
    },
    async signedIn(): Promise<boolean> {
      return (await stored()) !== null;
    },
    /** One sign-in at a time: a second ask waits for the first. */
    signIn(): Promise<GoogleSignInResult> {
      const client = port.client();
      if (!client) {
        return Promise.resolve({ ok: false, reason: "unavailable" });
      }
      signingIn ??= runSignIn(client).finally(() => {
        signingIn = null;
      });
      return signingIn;
    },
    /** A token good for the next request. Throws `signed-out` when there is no sign-in to renew. */
    async accessToken(options: { fresh?: boolean } = {}): Promise<string> {
      const tokens = await stored();
      if (!tokens) throw new RemoteFolderError("signed-out");
      if (
        !options.fresh &&
        tokens.access &&
        tokens.expiresAt - EXPIRY_MARGIN_MS > now()
      ) {
        return tokens.access;
      }
      renewing ??= renew().finally(() => {
        renewing = null;
      });
      return renewing;
    },
    /** Forgets the sign-in here and asks Google to end it. */
    async signOut(): Promise<void> {
      const tokens = await stored();
      await port.writeTokens(null);
      if (!tokens) return;
      await remoteRequest(fetcher, REVOKE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form({ token: tokens.refresh }),
      }).catch(() => {});
    },
  };
}
