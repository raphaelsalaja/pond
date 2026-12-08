import type { MiddlewareHandler } from "hono";
import { apiError } from "./errors";

const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "::1"]);

/** The name in a `Host` header, without its port or IPv6 brackets, lowercased. */
export function hostName(header: string): string {
  const value = header.trim().toLowerCase();
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    return end === -1 ? value : value.slice(1, end);
  }
  const colon = value.indexOf(":");
  /** More than one colon is a bare IPv6 address, which carries no port. */
  if (colon === -1 || value.indexOf(":", colon + 1) !== -1) return value;
  return value.slice(0, colon);
}

export function isAllowedHost(
  header: string | undefined,
  allowed: ReadonlyArray<string>,
): boolean {
  if (!header) return false;
  const name = hostName(header);
  return (
    LOOPBACK_NAMES.has(name) ||
    allowed.some((entry) => hostName(entry) === name)
  );
}

interface RemoteGuardOptions {
  /** Names a client may reach the server by, besides the loopback names. */
  allowedHosts: ReadonlyArray<string>;
  /** Exact browser origins allowed to call the server. Empty by default. */
  allowedOrigins: ReadonlyArray<string>;
}

/**
 * Guards the headless server before any route runs.
 * The `Host` check stops a page that rebinds its own name to this address; the `Origin` check stops
 * every browser page unless its origin was named at start.
 */
export function createRemoteGuard({
  allowedHosts,
  allowedOrigins,
}: RemoteGuardOptions): MiddlewareHandler {
  return async (c, next) => {
    if (!isAllowedHost(c.req.header("host"), allowedHosts)) {
      return apiError(
        c,
        "forbidden",
        "This server doesn't answer to that host name. Start it with --allow-host for each name clients use.",
      );
    }
    const origin = c.req.header("origin");
    if (origin !== undefined) {
      if (!allowedOrigins.includes(origin)) {
        return apiError(
          c,
          "forbidden",
          "Browsers can't call this server. Start it with --allow-origin to let one page in.",
        );
      }
      c.res.headers.set("Access-Control-Allow-Origin", origin);
      c.res.headers.set("Vary", "Origin");
      c.res.headers.set(
        "Access-Control-Allow-Headers",
        "authorization, content-type",
      );
      c.res.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      if (c.req.method === "OPTIONS") return c.body(null, 204);
    }
    await next();
  };
}
