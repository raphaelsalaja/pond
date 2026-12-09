import { z } from "zod";
import { SOURCES } from "./source-ids";
import type { Source } from "./source-ids";

interface RotatingSession {
  domains: ReadonlyArray<string>;
  /** Cookies the browser reissues each time it rotates the session. */
  rotates: ReadonlyArray<string>;
  /** Stays the same across rotations, so Pond can tell which Account holds the session. */
  sessionId: string;
}

/** Copies of these sessions stop working once the browser rotates them, so the extension forwards every rotation. */
export const ROTATING_SESSIONS: ReadonlyMap<Source, RotatingSession> = new Map([
  [
    "twitter",
    {
      domains: ["x.com"],
      rotates: ["auth_token", "ct0"],
      sessionId: "twid",
    },
  ],
  [
    "github",
    {
      domains: ["github.com"],
      rotates: ["user_session"],
      sessionId: "dotcom_user",
    },
  ],
  [
    "youtube",
    {
      domains: ["youtube.com", "google.com"],
      rotates: ["__Secure-1PSIDTS", "__Secure-3PSIDTS"],
      sessionId: "SID",
    },
  ],
]);

export const extensionCookieSchema = z.object({
  name: z.string().min(1),
  value: z.string(),
  domain: z.string().min(1),
  path: z.string().default("/"),
  secure: z.boolean().default(false),
  httpOnly: z.boolean().default(false),
  sameSite: z
    .enum(["unspecified", "no_restriction", "lax", "strict"])
    .default("unspecified"),
  expirationDate: z.number().nullable().optional(),
  hostOnly: z.boolean().optional(),
});
export type ExtensionCookie = z.infer<typeof extensionCookieSchema>;

const clientHintBrandSchema = z.object({
  brand: z.string().regex(/^[^"\\]{1,64}$/),
  version: z.string().regex(/^[\d.]{1,32}$/),
});

/** The user agent and client hints of the browser a session came from. */
export const browserAgentSchema = z.object({
  userAgent: z.string().min(1).max(512),
  brands: z.array(clientHintBrandSchema).min(1).max(10),
  platform: z.string().regex(/^[^"\\]{0,64}$/),
  mobile: z.boolean(),
});
export type BrowserAgent = z.infer<typeof browserAgentSchema>;

/** Only a Chromium browser's agent fits Pond's Chromium windows; another engine's would change the pages a Source serves. */
export function isChromiumAgent(agent: BrowserAgent): boolean {
  return agent.brands.some((b) => b.brand === "Chromium");
}

export const sessionImportPayloadSchema = z.object({
  source: z.enum(SOURCES),
  /** Empty when the browser holds no cookies for the source, so Pond can report it signed out. */
  cookies: z.array(extensionCookieSchema).max(500),
  /** Sources such as LinkedIn sign out every copy of a session used under another browser's user agent. */
  browser: browserAgentSchema.optional().catch(undefined),
});
export type SessionImportPayload = z.infer<typeof sessionImportPayloadSchema>;

export const sessionImportResponseSchema = z.object({
  ok: z.boolean(),
  imported: z.number(),
  connected: z.boolean(),
  accountId: z.string().optional(),
  reason: z.string().optional(),
});
export type SessionImportResponse = z.infer<typeof sessionImportResponseSchema>;

export const sessionRefreshResponseSchema = z.object({
  /** False when no Account uses the Source, so the extension can stop forwarding it. */
  tracked: z.boolean(),
  refreshed: z.boolean(),
});
export type SessionRefreshResponse = z.infer<
  typeof sessionRefreshResponseSchema
>;
