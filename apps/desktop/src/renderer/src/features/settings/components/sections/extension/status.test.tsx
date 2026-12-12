import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import {
  EXTENSION_CONNECTED_MS,
  ExtensionStatus,
  extensionStatus,
} from "./status";

describe("extensionStatus", () => {
  const now = Date.now();

  it("asks for an install when the extension never reached Pond", () => {
    expect(extensionStatus(null, now)).toEqual({
      status: "off",
      line: "Not connected. Install the extension, then open it once.",
    });
  });

  it("calls an extension that checked in recently connected", () => {
    expect(extensionStatus(now - 60_000, now)).toEqual({
      status: "on",
      line: "Connected",
    });
  });

  it("says when a quiet extension was last seen", () => {
    const line = extensionStatus(now - EXTENSION_CONNECTED_MS - 60_000, now);
    expect(line.status).toBe("off");
    expect(line.line).toMatch(/^Last seen 11 minutes ago$/);
  });
});

async function render(lastSeen: () => { at: number | null }) {
  bridge.use({ query: { "sources.extensionLastSeen": lastSeen } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ExtensionStatus />
      </QueryClientProvider>,
    ),
  );
  await act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, 0);
      }),
  );
  return {
    host,
    status: () => host.querySelector('[class*="item-description"]'),
    buttons: () =>
      [...host.querySelectorAll("button")].map((button) => button.textContent),
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

describe("ExtensionStatus", () => {
  it("shows a connected extension without a setup button", async () => {
    const view = await render(() => ({ at: Date.now() }));
    try {
      expect(view.status()?.hasAttribute("data-error")).toBe(false);
      expect(view.status()?.textContent).toBe("Connected");
      expect(view.buttons()).toEqual([]);
    } finally {
      await view.unmount();
    }
  });

  it("offers setup when the extension hasn't reached Pond", async () => {
    const view = await render(() => ({ at: null }));
    try {
      expect(view.status()?.hasAttribute("data-error")).toBe(false);
      expect(view.status()?.textContent).toBe(
        "Not connected. Install the extension, then open it once.",
      );
      expect(view.buttons()).toEqual(["Set Up"]);
    } finally {
      await view.unmount();
    }
  });

  it("says it couldn't check instead of claiming the extension is missing", async () => {
    const view = await render(() => {
      throw new Error("IPC closed");
    });
    try {
      expect(view.status()?.hasAttribute("data-error")).toBe(true);
      expect(view.host.textContent).not.toContain("Not connected");
      expect(view.buttons()).toEqual(["Try Again"]);
    } finally {
      await view.unmount();
    }
  });
});
