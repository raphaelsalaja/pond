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
/** Where tokens are asked for and ended. */
const TOKEN_HOST = /^oauth2\.googleapis\.com$/;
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
  warn?(message: string, cause: unknown): void;
  fetch?: RemoteFetch;
  now?: () => number;
  timeoutMs?: number;
}

export type GoogleSignInResult =
  | { ok: true }
  | { ok: false; reason: "unavailable" | "cancelled" | "failed" };

interface SigningIn {
  result: Promise<GoogleSignInResult>;
  /** Google's page for this sign-in, once the port for its answer is open. */
  page: string | null;
  stop: AbortController;
}

function base64Url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

function form(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

export function createGoogleAuth(port: GoogleAuthPort) {
  const fetcher = port.fetch ?? fetch;
  const now = port.now ?? Date.now;
  let signingIn: SigningIn | null = null;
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
    const response = await remoteRequest(fetcher, TOKEN_URL, TOKEN_HOST, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: fields.toString(),
    });
    if (response.status === 400 || response.status === 401) return null;
    if (!response.ok) throw new RemoteFolderError("unreachable");
    return remoteParse(response, TokenAnswer);
  }

  /** Waits for the browser to come back to a port on this computer with the answer, or for `stop`. */
  function awaitAnswer(
    server: Server,
    state: string,
    stop: AbortSignal,
  ): Promise<{ code: string } | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => resolve(null),
        port.timeoutMs ?? SIGN_IN_TIMEOUT_MS,
      );
      const end = () => {
        clearTimeout(timer);
        resolve(null);
      };
      if (stop.aborted) end();
      else stop.addEventListener("abort", end, { once: true });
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

  async function runSignIn(
    client: GoogleClient,
    stop: AbortSignal,
    opened: (page: string) => void,
  ): Promise<GoogleSignInResult> {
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
      const answer = awaitAnswer(server, state, stop);
      const page = `${AUTH_URL}?${form({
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
      })}`;
      opened(page);
      await port.openExternal(page);
      const got = await answer;
      if (!got || stop.aborted) return { ok: false, reason: "cancelled" };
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
    /**
     * One sign-in at a time. A second ask joins the first and opens Google's
     * page again, for the person who closed the tab and is trying once more.
     */
    signIn(): Promise<GoogleSignInResult> {
      const client = port.client();
      if (!client) {
        return Promise.resolve({ ok: false, reason: "unavailable" });
      }
      if (signingIn) {
        const { page, result } = signingIn;
        /** Whether or not the browser opens, the answer is the first sign-in's. */
        return page
          ? port.openExternal(page).then(
              () => result,
              () => result,
            )
          : result;
      }
      const stop = new AbortController();
      const current: SigningIn = {
        stop,
        page: null,
        result: runSignIn(client, stop.signal, (page) => {
          current.page = page;
        }).finally(() => {
          if (signingIn === current) signingIn = null;
        }),
      };
      signingIn = current;
      return current.result;
    },
    /** Ends a sign-in that is waiting for the browser, which then reads as cancelled. */
    cancelSignIn(): void {
      signingIn?.stop.abort();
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
    /**
     * Forgets the sign-in here, then asks Google to end it without making the
     * caller wait for the answer. With no sign-in stored it does nothing.
     */
    async signOut(): Promise<void> {
      const tokens = await stored();
      if (!tokens) return;
      await port.writeTokens(null);
      void remoteRequest(fetcher, REVOKE_URL, TOKEN_HOST, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form({ token: tokens.refresh }),
      }).catch((cause: unknown) =>
        port.warn?.("[pond google] sign-in not ended at Google", cause),
      );
    },
  };
}

export type GoogleAuth = ReturnType<typeof createGoogleAuth>;
