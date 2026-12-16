import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import {
  isInterstitial,
  looksLikeAuthWall,
  navigateWithTimeout,
} from "./navigation";

describe("looksLikeAuthWall", () => {
  it("catches Vimeo and Dribbble sign-in pages", () => {
    expect(looksLikeAuthWall("https://vimeo.com/log_in")).toBe(true);
    expect(looksLikeAuthWall("https://dribbble.com/session/new")).toBe(true);
    expect(looksLikeAuthWall("https://dribbble.com/signups/new")).toBe(true);
  });

  it("catches LinkedIn's sign-in and auth wall", () => {
    const signIn = "https://www.linkedin.com/uas/login?session_redirect=%2F";
    expect(looksLikeAuthWall(signIn)).toBe(true);
    expect(looksLikeAuthWall("https://www.linkedin.com/authwall")).toBe(true);
  });

  it("catches X's onboarding sign-in redirect", () => {
    expect(
      looksLikeAuthWall(
        "https://x.com/i/jf/onboarding/web?redirect_after_login=%2Fi%2Fbookmarks&mode=login",
      ),
    ).toBe(true);
    expect(looksLikeAuthWall("https://x.com/i/history")).toBe(false);
  });

  it("leaves content pages alone", () => {
    expect(looksLikeAuthWall("https://dribbble.com/simplebits/likes")).toBe(
      false,
    );
  });
});

describe("isInterstitial", () => {
  it("spots the Anubis proof-of-work page", () => {
    expect(
      isInterstitial(
        "https://unsplash.com/.within.website/?redir=%2Fbookmarks",
      ),
    ).toBe(true);
    expect(isInterstitial("https://unsplash.com/bookmarks")).toBe(false);
  });
});

/** Like Electron's page: a new load or a stop ends the one before it with ERR_ABORTED. */
class FakePage extends EventEmitter {
  stops = 0;
  private load: PromiseWithResolvers<void> | null = null;

  loadURL(): Promise<void> {
    this.interrupt();
    this.load = Promise.withResolvers<void>();
    return this.load.promise;
  }

  stop(): void {
    this.stops += 1;
    this.interrupt();
  }

  finish(): void {
    this.load?.resolve();
    this.load = null;
    this.emit("did-finish-load");
  }

  private interrupt(): void {
    this.load?.reject(new Error("ERR_ABORTED (-3)"));
    this.load = null;
  }
}

describe("navigateWithTimeout", () => {
  const STUCK = "https://example.com/stuck";
  const NEXT = "https://example.com/next";

  it("stops a page that doesn't load in time", async () => {
    const webContents = new FakePage();
    expect(await navigateWithTimeout({ webContents }, STUCK, 5)).toBe(false);
    expect(webContents.stops).toBe(1);
    expect(webContents.eventNames()).toEqual([]);
  });

  it("never stops the window's next page after an abort", async () => {
    const webContents = new FakePage();
    const controller = new AbortController();
    const stuck = navigateWithTimeout(
      { webContents },
      STUCK,
      20,
      controller.signal,
    );
    controller.abort();
    const next = navigateWithTimeout({ webContents }, NEXT, 60);
    await expect(stuck).rejects.toThrow("aborted");

    /** The next page outlasts the first one's timeout, so a second stop would be the stray one. */
    expect(await next).toBe(false);
    expect(webContents.stops).toBe(1);
    expect(webContents.eventNames()).toEqual([]);
  });

  it("doesn't touch the window when it was aborted beforehand", async () => {
    const webContents = new FakePage();
    const next = navigateWithTimeout({ webContents }, NEXT, 5000);
    await expect(
      navigateWithTimeout({ webContents }, STUCK, 20, AbortSignal.abort()),
    ).rejects.toThrow("aborted");
    webContents.finish();
    expect(await next).toBe(true);
  });
});
