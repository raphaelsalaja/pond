import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { RuleActivity } from ".";
import { emptyRule } from "../../lib/draft";
import type { RuleNames } from "../../lib/summary";

const RULE = {
  ...emptyRule(),
  id: "rule-1",
  name: "Reading List",
  createdAt: 1,
  updatedAt: 1,
};

const NAMES: RuleNames = {
  folder: () => null,
  owner: () => null,
  predicate: () => "a condition",
};

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
let loads: number;

beforeEach(() => {
  loads = 0;
  bridge.use({
    query: {
      "rules.activity": () => {
        loads += 1;
        if (loads === 1) throw new Error("Database is locked");
        return [];
      },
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

it("says when activity can't load instead of looking empty", async () => {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MotionConfig reducedMotion="always">
          <RuleActivity rule={RULE} names={NAMES} onClose={() => {}} />
        </MotionConfig>
      </QueryClientProvider>,
    );
  });
  await settle();

  const alert = document.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Couldn’t Load Activity");
  expect(document.body.textContent).not.toContain("hasn’t matched");

  const retry = [...document.querySelectorAll("button")].find(
    (node) => node.textContent === "Try Again",
  );
  await act(async () => retry?.click());
  await settle();

  expect(loads).toBe(2);
  expect(document.body.textContent).toContain(
    "This Rule hasn’t matched a Save yet.",
  );
  expect(document.body.textContent).not.toContain("Couldn’t Load Activity");
});
