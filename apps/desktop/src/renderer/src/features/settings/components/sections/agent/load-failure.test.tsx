import { DEFAULT_PREFS } from "@pond/schema";
import { Tooltip } from "@pond/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { AgentSection } from "./index";
import { ModelsSettings } from "./models";
import { PersonalizationSection } from "./personalization";

function tryAgain(host: ParentNode, what: string) {
  const title = Array.from(host.querySelectorAll("h3")).find(
    (heading) => heading.textContent === `Couldn't Load ${what}`,
  );
  let row = title?.parentElement;
  while (row && !row.querySelector("button")) row = row.parentElement;
  const button = row?.querySelector("button");
  if (!button) throw new Error(`Missing Try Again for ${what}`);
  expect(button.textContent).toBe("Try Again");
  return button;
}

/** One test, because prefs load once per renderer: after Try Again succeeds, every page has them. */
it("offers Try Again on every AI page when settings fail to load", async () => {
  let prefsFail = true;
  let retried = Promise.withResolvers<void>();
  bridge.use({
    query: {
      "settings.getPrefs": () => {
        retried.resolve();
        if (prefsFail) throw new Error("Disk unavailable");
        return DEFAULT_PREFS;
      },
      "agent.keys": () => [],
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Tooltip.Provider>
            <AgentSection />
            <ModelsSettings />
            <PersonalizationSection />
          </Tooltip.Provider>
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Couldn't Load Providers");
      expect(host.textContent).toContain("Couldn't Load Models");
      expect(host.textContent).toContain("Couldn't Load Personalization");
    });
    expect(host.querySelector("#agent-profile")).toBeNull();

    retried = Promise.withResolvers<void>();
    await act(async () => tryAgain(host, "Providers").click());
    await act(async () => retried.promise);
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Couldn't Load Providers");
    });

    prefsFail = false;
    await act(async () => tryAgain(host, "Personalization").click());
    await vi.waitFor(() => {
      expect(host.querySelector("#agent-profile")).not.toBeNull();
      expect(host.textContent).toContain("Cloud Providers");
      expect(host.textContent).toContain("Connect a provider first.");
    });
    expect(host.textContent).not.toContain("Couldn't Load");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
