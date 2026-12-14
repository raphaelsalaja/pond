import { z } from "zod";
import type { RemoteStore } from "./remote";

/** Pond's own service: sign in with an email code, and it keeps the encrypted Library. */
export const POND_SYNC_URL = "https://sync.pond.so";

export interface PondSyncOptions {
  /** Leave out for Pond's own service. A self-hosted server gives its own address. */
  url?: string;
  /** The device token from signing in. */
  token?: string;
  fetch?: typeof fetch;
}

/** Thrown when Pond Sync answers with an error. `code` is stable; `message` is for people. */
export class PondSyncError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PondSyncError";
  }
}

const PlanStatus = z.enum(["trial", "active", "past_due", "expired"]);
export type PondSyncPlanStatus = z.infer<typeof PlanStatus>;

const Account = z.object({
  id: z.string(),
  email: z.string(),
  plan: z.object({
    status: PlanStatus,
    canWrite: z.boolean(),
    trialEndsAt: z.string(),
    renewsAt: z.string().nullable(),
    manageable: z.boolean(),
  }),
  usage: z.object({ usedBytes: z.number(), quotaBytes: z.number() }),
});
export type PondSyncAccount = z.infer<typeof Account>;

const Device = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  current: z.boolean(),
});
export type PondSyncDevice = z.infer<typeof Device>;

const Library = z.object({
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  usedBytes: z.number(),
});
export type PondSyncLibrary = z.infer<typeof Library>;

const NewDevice = z.object({
  token: z.string(),
  device: z.object({ id: z.string(), name: z.string() }),
});
const SignedIn = NewDevice.extend({ account: Account });
const Devices = z.object({ devices: z.array(Device) });
const Libraries = z.object({ libraries: z.array(Library) });
const Folders = z.object({ folders: z.array(z.string()) });
const Url = z.object({ url: z.string() });
const Failure = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
});

/** The JSON bodies the client sends. */
type RequestBody = Record<string, string>;

const UNREACHABLE = "Couldn't reach Pond Sync. Check your connection.";

function baseOf(options: PondSyncOptions): string {
  return (options.url ?? POND_SYNC_URL).replace(/\/+$/, "");
}

async function failure(response: Response): Promise<PondSyncError> {
  const parsed = Failure.safeParse(await response.json().catch(() => null));
  const body = parsed.success ? parsed.data : {};
  return new PondSyncError(
    response.status,
    body.error ?? String(response.status),
    body.message ?? `Pond Sync answered ${response.status}.`,
  );
}

function requester(options: PondSyncOptions) {
  const send = options.fetch ?? fetch;
  const base = baseOf(options);
  return async (
    method: string,
    path: string,
    body?: RequestBody,
  ): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (options.token) headers["authorization"] = `Bearer ${options.token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let response: Response;
    try {
      response = await send(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new PondSyncError(0, "unreachable", UNREACHABLE);
    }
    if (!response.ok) throw await failure(response);
    return response;
  };
}

async function read<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new PondSyncError(
      response.status,
      "bad_response",
      "Pond Sync sent an answer this version of Pond doesn't understand. Update Pond and try again.",
    );
  }
  return parsed.data;
}

/** Signing in, the plan and the devices on an account. */
export function createPondSyncClient(options: PondSyncOptions = {}) {
  const request = requester(options);
  return {
    url: baseOf(options),
    async requestCode(email: string): Promise<void> {
      await request("POST", "/v1/auth/code", { email });
    },
    async signIn(email: string, code: string, device: string) {
      const response = await request("POST", "/v1/auth/token", {
        email,
        code,
        device,
      });
      return read(response, SignedIn);
    },
    async account(): Promise<PondSyncAccount> {
      return read(await request("GET", "/v1/account"), Account);
    },
    async devices(): Promise<Array<PondSyncDevice>> {
      return (await read(await request("GET", "/v1/devices"), Devices)).devices;
    },
    /** A token for another device, such as a phone this computer pairs with a code. */
    async addDevice(
      name: string,
    ): Promise<{ token: string; device: { id: string; name: string } }> {
      return read(await request("POST", "/v1/devices", { name }), NewDevice);
    },
    async removeDevice(id: string): Promise<void> {
      await request("DELETE", `/v1/devices/${encodeURIComponent(id)}`);
    },
    async signOut(): Promise<void> {
      await request("DELETE", "/v1/session");
    },
    async libraries(): Promise<Array<PondSyncLibrary>> {
      return (await read(await request("GET", "/v1/libraries"), Libraries))
        .libraries;
    },
    async deleteLibrary(id: string): Promise<void> {
      await request("DELETE", `/v1/libraries/${encodeURIComponent(id)}`);
    },
    async deleteAccount(): Promise<void> {
      await request("DELETE", "/v1/account");
    },
    /** A Stripe page to subscribe on, to open in the browser. */
    async checkoutUrl(): Promise<string> {
      return (await read(await request("POST", "/v1/billing/checkout"), Url))
        .url;
    },
    /** A Stripe page to change or cancel the plan, to open in the browser. */
    async portalUrl(): Promise<string> {
      return (await read(await request("POST", "/v1/billing/portal"), Url)).url;
    },
  };
}

export type PondSyncClient = ReturnType<typeof createPondSyncClient>;

/** A `RemoteStore` that keeps one Library in Pond Sync. */
export function createPondSyncStore(
  options: PondSyncOptions & { token: string; libraryId: string },
): RemoteStore {
  const send = options.fetch ?? fetch;
  const base = `${baseOf(options)}/v1/libraries/${encodeURIComponent(options.libraryId)}`;
  const authorization = `Bearer ${options.token}`;
  const objectUrl = (key: string) => {
    const parts = key.split("/");
    if (parts.some((part) => part === "" || part === "." || part === "..")) {
      throw new PondSyncError(
        0,
        "bad_key",
        `Pond doesn't write a key like ${key}.`,
      );
    }
    return `${base}/objects/${parts.map(encodeURIComponent).join("/")}`;
  };

  async function call(
    url: string,
    method = "GET",
    body?: Uint8Array,
  ): Promise<Response> {
    const headers = new Headers({ authorization });
    if (body) headers.set("content-type", "application/octet-stream");
    try {
      return await send(url, {
        method,
        headers,
        body: body ? new Uint8Array(body).buffer : undefined,
      });
    } catch {
      throw new PondSyncError(0, "unreachable", UNREACHABLE);
    }
  }

  return {
    async get(key) {
      const response = await call(objectUrl(key));
      if (response.status === 404) return null;
      if (!response.ok) throw await failure(response);
      return new Uint8Array(await response.arrayBuffer());
    },
    async put(key, body) {
      const response = await call(objectUrl(key), "PUT", body);
      if (!response.ok) throw await failure(response);
    },
    async exists(key) {
      const response = await call(objectUrl(key), "HEAD");
      if (response.status === 404) return false;
      if (!response.ok) throw await failure(response);
      return true;
    },
    async listFolders(prefix) {
      const response = await call(
        `${base}/folders?${new URLSearchParams({ prefix }).toString()}`,
      );
      if (!response.ok) throw await failure(response);
      return (await read(response, Folders)).folders;
    },
  };
}
