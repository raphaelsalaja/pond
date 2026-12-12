import type { RuleList } from "@shared/rule-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { RulesSection } from ".";
import { emptyRule } from "../../lib/draft";

const LIST: RuleList = {
  rules: [
    {
      rule: {
        ...emptyRule(),
        id: "rule-1",
        name: "Reading List",
        actions: [{ kind: "addTags", tags: ["Reading"] }],
        createdAt: 1,
        updatedAt: 1,
      },
      stats: {
        lastRunAt: null,
        matched: 0,
        changed: 0,
        failed: 0,
        lastError: null,
        lastErrorAt: null,
      },
      missingFolderIds: [],
    },
  ],
  unreadable: 0,
  autoTags: [],
};

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
let fail: boolean;

beforeEach(() => {
  fail = false;
  bridge.use({
    query: {
      "rules.list": () => {
        if (fail) throw new Error("rules.json is locked");
        return LIST;
      },
      "rules.applyState": () => ({ status: "idle" }),
      "accounts.list": () => ({ accounts: [] }),
      "watches.list": () => ({ watches: [] }),
    },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

it("keeps the last Rules on screen when a background refresh fails", async () => {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MotionConfig reducedMotion="always">
          <RulesSection />
        </MotionConfig>
      </QueryClientProvider>,
    );
  });
  await settle();
  expect(host.textContent).toContain("Reading List");

  fail = true;
  await act(async () => {
    await client.refetchQueries({ queryKey: ["rules.list"] });
  });
  await settle();

  expect(host.textContent).toContain("Reading List");
  expect(host.textContent).not.toContain("Rules couldn’t be read.");
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    "Couldn’t refresh Rules.",
  );

  fail = false;
  await act(async () => {
    await client.refetchQueries({ queryKey: ["rules.list"] });
  });
  await settle();

  expect(host.textContent).not.toContain("Couldn’t refresh Rules.");
});
