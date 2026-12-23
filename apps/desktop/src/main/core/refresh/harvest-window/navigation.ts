import { setTimeout as sleep } from "node:timers/promises";
import type { BrowserWindow, WebContents } from "electron";
import log from "electron-log/main.js";
import { z } from "zod";
import { noteWalkAnswer } from "../../pipeline/source-admission";

export function looksLikeAuthWall(currentUrl: string): boolean {
  try {
    const u = new URL(currentUrl);
    const p = u.pathname.toLowerCase();
    if (
      p.startsWith("/login") ||
      p.startsWith("/log-in") ||
      p.startsWith("/log_in") ||
      p.startsWith("/signin") ||
      p.startsWith("/sign-in") ||
      p.startsWith("/sign_in") ||
      p.startsWith("/signup") ||
      p.startsWith("/sign-up") ||
      p.startsWith("/session/new") ||
      p.startsWith("/register") ||
      p.startsWith("/i/flow/login") ||
      p.startsWith("/accounts/login") ||
      p.startsWith("/uas/login") ||
      p.startsWith("/auth")
    ) {
      return true;
    }
    /** X's x-web client sends signed-out visitors to its onboarding flow with the page they wanted. */
    if (
      p.startsWith("/i/jf/onboarding") &&
      u.searchParams.has("redirect_after_login")
    ) {
      return true;
    }
    if (u.hostname.includes("accounts.google.com")) return true;
    if (u.hostname.includes("login.reddit.com")) return true;
    return false;
  } catch {
    return false;
  }
}

export function looksLikeChallenge(currentUrl: string): null | {
  kind: "challenge" | "checkpoint" | "captcha";
} {
  try {
    const u = new URL(currentUrl);
    const p = u.pathname.toLowerCase();
    const hay = `${p}?${u.search.toLowerCase()}`;
    if (p.includes("/challenge") || hay.includes("challenge")) {
      return { kind: "challenge" };
    }
    if (p.includes("/checkpoint")) return { kind: "checkpoint" };
    if (
      p.includes("/account/access") ||
      p.includes("/i/flow/consent") ||
      p.includes("/captcha") ||
      u.hostname.includes("funcaptcha") ||
      u.hostname.includes("arkoselabs")
    ) {
      return { kind: "captcha" };
    }
    return null;
  } catch {
    return null;
  }
}

type LoadFailed = (
  event: Electron.Event,
  code: number,
  desc: string,
  failedUrl: string,
  isMainFrame: boolean,
) => void;

/** The part of a window that loading a page needs, so a test can stand in for it. */
interface NavigationWindow {
  webContents: Pick<WebContents, "loadURL" | "stop"> & {
    once(event: "did-finish-load", listener: () => void): void;
    on(event: "did-fail-load", listener: LoadFailed): void;
    off(event: "did-finish-load", listener: () => void): void;
    off(event: "did-fail-load", listener: LoadFailed): void;
  };
}

/**
 * Loads `url` and says whether it finished in time. An abort rejects at once and drops the timeout,
 * which would otherwise stop whatever page the window shows next.
 */
export async function navigateWithTimeout(
  win: NavigationWindow,
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  signal?.throwIfAborted();
  const wc = win.webContents;
  const { promise: finished, resolve } = Promise.withResolvers<boolean>();
  const onDone = () => resolve(true);
  const onFail: LoadFailed = (_e, code, desc, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    log.info("[pond scrape] nav load failed", { code, desc, failedUrl });
    resolve(false);
  };
  wc.once("did-finish-load", onDone);
  wc.on("did-fail-load", onFail);

  /** loadURL can hang on stalled hosts; race the whole nav against a timeout and stop on miss. */
  const navPromise = (async () => {
    try {
      await wc.loadURL(url);
    } catch (error) {
      if (error instanceof Error && error.message.includes("ERR_ABORTED")) {
        return finished;
      }
      log.info("[pond scrape] loadURL rejected", {
        url,
        err: error instanceof Error ? error.message : String(error),
      });
      return false as const;
    }
    return finished;
  })();
  const TIMEOUT = Symbol("nav-timeout");
  const result = await Promise.race([
    navPromise,
    sleep(timeoutMs, TIMEOUT, { signal }),
  ]).finally(() => {
    wc.off("did-finish-load", onDone);
    wc.off("did-fail-load", onFail);
  });
  if (result === TIMEOUT) {
    try {
      wc.stop();
    } catch {
      /** The window may already be destroyed, and the navigation counts as failed either way. */
    }
    return false;
  }
  if (result === true) noteWalkAnswer(200);
  return result === true;
}

/** Anubis serves its proof-of-work page here, then redirects back once the browser solves it. */
export function isInterstitial(currentUrl: string): boolean {
  try {
    return new URL(currentUrl).pathname.startsWith("/.within.website");
  } catch {
    return false;
  }
}

export async function waitPastInterstitial(
  win: BrowserWindow,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!win.isDestroyed() && isInterstitial(win.webContents.getURL())) {
    if (Date.now() > deadline) return false;
    await sleep(250);
  }
  return !win.isDestroyed();
}

const PageChallengeSchema = z.enum(["challenge", "captcha"]);

/** A "challenge" is a script the browser can pass on its own; a "captcha" needs a person. */
export type PageChallenge = z.infer<typeof PageChallengeSchema>;

type ChallengePage = Pick<
  WebContents,
  "executeJavaScript" | "isDestroyed" | "isLoadingMainFrame"
>;

const CHALLENGE_POLL_MS = 500;
const CHALLENGE_READ_MS = 2000;

/** Reads as no challenge when the page can't answer, so a broken read keeps its own failure. */
export async function readPageChallenge(
  page: ChallengePage,
  expression: string,
): Promise<PageChallenge | null> {
  if (page.isDestroyed()) return null;
  const raw: unknown = await Promise.race([
    page.executeJavaScript(expression, true).catch(() => null),
    sleep(CHALLENGE_READ_MS).then(() => null),
  ]);
  return PageChallengeSchema.safeParse(raw).data ?? null;
}

/** Passing a script challenge reloads the page, which would cut off an in-page wait, so this polls from outside it. */
export async function waitPastPageChallenge(
  page: ChallengePage,
  expression: string,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  let challenged = false;
  while (!page.isDestroyed()) {
    if (!page.isLoadingMainFrame()) {
      const found = await readPageChallenge(page, expression);
      challenged ||= found === "challenge";
      /** A reload that starts mid-read also reads as no challenge. */
      if (found !== "challenge" && !page.isLoadingMainFrame()) return true;
    }
    if (Date.now() >= deadline) return !challenged;
    await sleep(CHALLENGE_POLL_MS);
  }
  return true;
}
