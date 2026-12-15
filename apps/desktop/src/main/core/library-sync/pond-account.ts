/** The Pond Sync account this computer is signed in to. Its device token lives in the keychain. */
import {
  createPondSyncClient,
  createPondSyncStore,
  PondSyncError,
} from "@pond/sync";
import type { PondSyncAccount, RemoteStore } from "@pond/sync";
import { z } from "zod";
import { KEYCHAIN_POND_SYNC } from "../../../shared/constants";
import type {
  PondSyncAccountState,
  PondSyncFailure,
  PondSyncLibrarySummary,
} from "../../../shared/pond-sync-contracts";
import type { SecretStore } from "./config";

const SessionSchema = z.object({
  server: z.string().min(1),
  email: z.string().min(1),
  token: z.string().min(1),
});
type Session = z.infer<typeof SessionSchema>;

const FAILURES = new Set<string>([
  "too_soon",
  "code_wrong",
  "code_expired",
  "too_many_attempts",
  "signed_out",
  "already_subscribed",
  "no_subscription",
  "billing_unavailable",
  "unreachable",
]);

function isFailure(code: string): code is PondSyncFailure {
  return FAILURES.has(code);
}

/** Turns a Pond Sync error into a reason the renderer has copy for. `bad_request` means the field it sent. */
function failureOf(
  cause: unknown,
  badRequest: PondSyncFailure = "server_error",
): PondSyncFailure {
  if (!(cause instanceof PondSyncError)) return "server_error";
  if (cause.code === "bad_request") return badRequest;
  return isFailure(cause.code) ? cause.code : "server_error";
}

type Failed = { ok: false; reason: PondSyncFailure };

function infoOf(account: PondSyncAccount) {
  return {
    email: account.email,
    plan: account.plan,
    usedBytes: account.usage.usedBytes,
    quotaBytes: account.usage.quotaBytes,
  };
}

export interface PondAccountDeps {
  secrets: SecretStore;
  /** Where a new sign-in goes. Null when there's no server. A signed-in computer keeps the server it signed in to. */
  server: string | null;
  deviceName: string;
  fetch?: typeof fetch;
}

export function createPondAccount(deps: PondAccountDeps) {
  let loaded: Promise<Session | null> | null = null;

  async function read(): Promise<Session | null> {
    const raw = await deps.secrets.getSecret(KEYCHAIN_POND_SYNC);
    if (!raw) return null;
    try {
      const parsed = SessionSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  function session(): Promise<Session | null> {
    loaded ??= read();
    return loaded;
  }

  async function save(next: Session | null): Promise<void> {
    loaded = Promise.resolve(next);
    if (next)
      await deps.secrets.setSecret(KEYCHAIN_POND_SYNC, JSON.stringify(next));
    else await deps.secrets.deleteSecret(KEYCHAIN_POND_SYNC);
  }

  const clientFor = (current: Session) =>
    createPondSyncClient({
      url: current.server,
      token: current.token,
      fetch: deps.fetch,
    });

  async function signedIn(): Promise<{ ok: true; session: Session } | Failed> {
    const current = await session();
    return current
      ? { ok: true, session: current }
      : { ok: false, reason: "signed_out" };
  }

  return {
    async state(): Promise<PondSyncAccountState> {
      const current = await session();
      if (!current) return { signedIn: false, server: deps.server };
      try {
        const account = await clientFor(current).account();
        return {
          signedIn: true,
          server: current.server,
          email: account.email,
          account: infoOf(account),
          error: null,
        };
      } catch (cause) {
        const reason = failureOf(cause);
        /** The token was revoked, such as from another device's device list. */
        if (reason === "signed_out") {
          await save(null);
          return { signedIn: false, server: deps.server };
        }
        return {
          signedIn: true,
          server: current.server,
          email: current.email,
          account: null,
          error: reason,
        };
      }
    },

    async requestCode(email: string): Promise<{ ok: true } | Failed> {
      if (!deps.server) return { ok: false, reason: "unreachable" };
      try {
        await createPondSyncClient({
          url: deps.server,
          fetch: deps.fetch,
        }).requestCode(email);
        return { ok: true };
      } catch (cause) {
        return { ok: false, reason: failureOf(cause, "bad_email") };
      }
    },

    async signIn(email: string, code: string): Promise<{ ok: true } | Failed> {
      if (!deps.server) return { ok: false, reason: "unreachable" };
      try {
        const signed = await createPondSyncClient({
          url: deps.server,
          fetch: deps.fetch,
        }).signIn(email, code.replaceAll(/\s/g, ""), deps.deviceName);
        await save({
          server: deps.server,
          email: signed.account.email,
          token: signed.token,
        });
        return { ok: true };
      } catch (cause) {
        return { ok: false, reason: failureOf(cause, "code_wrong") };
      }
    },

    /** Signs this computer out. Its device token stops working even if the server can't be reached now. */
    async signOut(): Promise<void> {
      const current = await session();
      if (current)
        await clientFor(current)
          .signOut()
          .catch(() => undefined);
      await save(null);
    },

    async billingUrl(
      page: "subscribe" | "manage",
    ): Promise<{ ok: true; url: string } | Failed> {
      const current = await signedIn();
      if (!current.ok) return current;
      const client = clientFor(current.session);
      try {
        const url =
          page === "subscribe"
            ? await client.checkoutUrl()
            : await client.portalUrl();
        return { ok: true, url };
      } catch (cause) {
        return { ok: false, reason: failureOf(cause) };
      }
    },

    async libraries(): Promise<
      { ok: true; libraries: Array<PondSyncLibrarySummary> } | Failed
    > {
      const current = await signedIn();
      if (!current.ok) return current;
      try {
        return {
          ok: true,
          libraries: await clientFor(current.session).libraries(),
        };
      } catch (cause) {
        return { ok: false, reason: failureOf(cause) };
      }
    },

    /** A Library's place in Pond Sync. It reads the token on each call, so signing in again takes effect at once. */
    storeFor(library: string): RemoteStore {
      async function store(): Promise<RemoteStore> {
        const current = await session();
        if (!current) {
          throw new PondSyncError(
            401,
            "signed_out",
            "Sign in to Pond Sync to keep syncing.",
          );
        }
        return createPondSyncStore({
          url: current.server,
          token: current.token,
          libraryId: library,
          fetch: deps.fetch,
        });
      }
      return {
        get: async (key) => (await store()).get(key),
        put: async (key, body) => (await store()).put(key, body),
        exists: async (key) => (await store()).exists(key),
        listFolders: async (prefix) => (await store()).listFolders(prefix),
      };
    },
  };
}
