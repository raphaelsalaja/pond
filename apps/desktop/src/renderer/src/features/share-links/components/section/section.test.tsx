import type { ShareHostSummary, ShareLink } from "@shared/share-link-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { ShareLinksSection } from "./";

afterEach(() => {
  toastManager.close();
  bridge.reset();
});

async function settle() {
  for (let tick = 0; tick < 5; tick++) {
    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 0);
        }),
    );
  }
}

const HOST: ShareHostSummary = {
  provider: "r2",
  endpoint: "https://example.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "pond",
  publicUrl: "https://share.example.com",
  accessKeyId: "key",
  expireAfterDays: null,
};

const LINK: ShareLink = {
  id: "abcdefghijklmnopqrstuvwxyz",
  kind: "folder",
  title: "Moodboard",
  target: { ids: ["a"] },
  url: "https://share.example.com/abc",
  status: "live",
  createdAt: 0,
  updatedAt: 0,
  expiresAt: null,
  saves: 1,
  bytes: 10,
  keys: [],
};

async function render() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ShareLinksSection />
      </QueryClientProvider>,
    ),
  );
  await settle();
  return {
    host,
    cleanup: async () => {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
    },
  };
}

it("says it couldn't load instead of offering to set up again", async () => {
  bridge.use({
    query: {
      "shareHost.get": () => {
        throw new Error("Keychain locked");
      },
      "shareLinks.list": () => {
        throw new Error("Keychain locked");
      },
    },
  });
  const { host, cleanup } = await render();
  try {
    expect(host.textContent).toContain("Couldn't Load Share Host");
    expect(host.textContent).toContain("Couldn't Load Share Links");
    expect(host.textContent).not.toContain("No Share Host");
    expect(host.textContent).not.toContain("No Share Links");
  } finally {
    await cleanup();
  }
});

it("lets you try Update again after it fails", async () => {
  bridge.use({
    query: {
      "shareHost.get": () => ({ host: HOST }),
      "shareLinks.list": () => [LINK],
      "shareLinks.update": async () => {
        throw new Error("Network down");
      },
    },
  });
  const { host, cleanup } = await render();
  const updateButton = () =>
    [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Update",
    );
  try {
    expect(updateButton()?.disabled).toBe(false);
    await act(async () => updateButton()?.click());
    await settle();
    expect(updateButton()?.disabled).toBe(false);
  } finally {
    await cleanup();
  }
});

function button(label: string) {
  return [...document.querySelectorAll("button")].find(
    (entry) => entry.textContent === label,
  );
}

it("shows one Off row with no Share Host, and Set Up turns Share Links on", async () => {
  let saved: ShareHostSummary | null = null;
  bridge.use({
    query: {
      "shareHost.get": () => ({ host: saved }),
      "shareLinks.list": () => [],
      "shareHost.save": () => {
        saved = HOST;
        return { ok: true };
      },
    },
  });
  const { host, cleanup } = await render();
  try {
    expect(host.textContent).toContain("Share Links Are Off");
    expect(host.querySelectorAll("h3")).toHaveLength(1);
    expect(
      host.querySelector("[data-status]")?.getAttribute("data-status"),
    ).toBe("off");
    expect(host.textContent).not.toContain("No Share Links");

    await act(async () => button("Set Up")?.click());
    await settle();
    expect(document.body.textContent).toContain("Set Up Share Host");
    await act(async () => button("Check and Save")?.click());
    await settle();

    expect(host.textContent).not.toContain("Share Links Are Off");
    expect(host.textContent).toContain("https://share.example.com");
    expect(host.textContent).toContain("No Share Links");
  } finally {
    await cleanup();
  }
});

it("keeps the Off reason beside links that outlived their Share Host", async () => {
  bridge.use({
    query: {
      "shareHost.get": () => ({ host: null }),
      "shareLinks.list": () => [LINK],
    },
  });
  const { host, cleanup } = await render();
  try {
    expect(host.textContent).toContain("Share Links Are Off");
    expect(host.textContent).toContain("Moodboard");
  } finally {
    await cleanup();
  }
});
