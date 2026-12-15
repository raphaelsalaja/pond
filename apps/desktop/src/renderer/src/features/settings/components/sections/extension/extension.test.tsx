import { PrefsSchema } from "@pond/schema";
import type { QueryResult } from "@shared/query-contracts";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { setAppRouter } from "@/shared/lib/app-router";
import { bridge } from "@/shared/test/pond-bridge";
import { ExtensionSources } from "./";

function twitterAccount(
  id: string,
): QueryResult<"accounts.list">["accounts"][number] {
  return {
    id,
    source: "twitter",
    handle: "@pond",
    identityKey: null,
    label: null,
    addedAt: "2026-10-20T00:00:00.000Z",
    sync: {
      lastSyncedAt: null,
      lastError: null,
      highWaterMark: null,
      lastFullSyncAt: null,
      knownCount: 0,
      runningSince: null,
      importScope: { listKinds: ["saved"] },
    },
    connected: true,
    syncing: false,
  };
}

function mountRouter() {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/settings/extension"] }),
  });
  setAppRouter(router);
  return router;
}

it("turns Twitter likes off while the Twitter Account imports bookmarks only", async () => {
  const router = mountRouter();
  bridge.use({
    query: {
      "accounts.list": () => ({ accounts: [twitterAccount("x-account")] }),
      "settings.getPrefs": () => PrefsSchema.parse({}),
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ExtensionSources />));
    const likes = (label: string) =>
      host.querySelector(`[aria-label="${label}"]`);

    expect(likes("Twitter Likes")?.getAttribute("aria-checked")).toBe("false");
    expect(likes("Twitter Likes")?.hasAttribute("data-disabled")).toBe(true);
    expect(host.textContent).toContain(
      "Skipped in your Twitter account's filters.",
    );
    expect(likes("Instagram Likes")?.getAttribute("aria-checked")).toBe("true");
    expect(likes("Instagram Likes")?.hasAttribute("data-disabled")).toBe(false);
    expect(host.textContent).toContain(
      "Save posts as soon as you like them, without waiting for an account fetch.",
    );
    expect(
      [...host.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === "Instagram account's filters",
      ),
    ).toBeUndefined();

    const open = [...host.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Twitter account's filters",
    );
    expect(open).toBeDefined();
    await act(async () => open?.click());
    expect(router.history.location.href).toBe(
      "/sources/account/x-account?page=filters",
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("opens Sources when multiple Accounts for the same site skip Likes", async () => {
  const router = mountRouter();
  bridge.use({
    query: {
      "accounts.list": () => ({
        accounts: [twitterAccount("x-1"), twitterAccount("x-2")],
      }),
      "settings.getPrefs": () => PrefsSchema.parse({}),
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ExtensionSources />));
    expect(host.textContent).toContain(
      "Skipped by 2 Twitter accounts in Sources.",
    );
    const open = [...host.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Sources",
    );
    expect(open).toBeDefined();
    await act(async () => open?.click());
    expect(router.history.location.href).toBe("/sources");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
