import type { ApiTokenInfo } from "@pond/schema/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { CreateTokenDialog } from "./create-dialog";
import { LocalApiSection } from "./index";

const TOKEN: ApiTokenInfo = {
  id: "t1",
  name: "Alfred workflow",
  scopes: ["search"],
  createdAt: 0,
  lastUsedAt: null,
};

async function settle() {
  await act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, 0);
      }),
  );
}

async function render(node: React.ReactNode) {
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
        {node}
      </QueryClientProvider>,
    ),
  );
  await settle();
  return {
    host,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (entry) => entry.textContent === label,
  );
  if (!found) throw new Error(`Missing ${label} button`);
  return found;
}

it("says the tokens didn't load instead of claiming there are none", async () => {
  let fail = true;
  bridge.use({
    query: {
      "apiTokens.list": () => {
        if (fail) throw new Error("IPC closed");
        return {
          tokens: [TOKEN],
        };
      },
    },
  });
  const view = await render(<LocalApiSection />);
  try {
    expect(view.host.textContent).toContain("Couldn't Load Tokens");
    expect(view.host.textContent).not.toContain("No Tokens");
    fail = false;
    await act(async () => button("Try Again").click());
    await settle();
    expect(view.host.textContent).toContain("Alfred workflow");
    expect(view.host.textContent).not.toContain("Couldn't Load Tokens");
  } finally {
    await view.unmount();
  }
});

it("says so when the new token can't be copied", async () => {
  bridge.use({
    query: {
      "apiTokens.create": () => ({ token: "pond_secret", info: TOKEN }),
      "clipboard.writeText": () => {
        throw new Error("IPC closed");
      },
    },
  });
  const view = await render(
    <CreateTokenDialog onCreated={async () => {}} onClose={() => {}} />,
  );
  try {
    const name = document.querySelector<HTMLInputElement>("input");
    const form = document.querySelector("form");
    if (!name || !form) throw new Error("Missing token form");
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setValue?.call(name, "Alfred workflow");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => form.requestSubmit());
    await settle();
    await act(async () => button("Copy Token").click());
    await settle();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't copy the token. Select it and copy it instead.",
    );
    expect(button("Copy Token")).toBeTruthy();
  } finally {
    await view.unmount();
  }
});
