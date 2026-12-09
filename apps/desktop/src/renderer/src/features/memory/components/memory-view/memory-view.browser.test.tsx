import { Dialog } from "@pond/ui";
import type {
  MemoryView as MemoryViewData,
  MemoryViewUnit,
} from "@shared/memory-view";
import type { QueryInput } from "@shared/query-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { MemoryView } from ".";

function unit(
  fields: Partial<MemoryViewUnit> & Pick<MemoryViewUnit, "id" | "title">,
): MemoryViewUnit {
  return {
    path: `${fields.id}.md`,
    kind: "world",
    scope: "global",
    body: fields.title,
    actor: "extractor:koi",
    recordedAt: "2026-12-09T00:00:00.000Z",
    occurredAt: null,
    saves: [],
    chats: [],
    contradicts: [],
    entities: [],
    entityType: null,
    aliases: [],
    supersedes: null,
    confirmedAt: null,
    staleAt: null,
    forgottenAt: null,
    mergedInto: null,
    ...fields,
  };
}

/** A control by its accessible label or text; a memory row by the title it starts with. */
const button = (label: string) => {
  const controls = [
    ...document.querySelectorAll<HTMLElement>("button, [role='menuitem']"),
  ];
  const found =
    controls.find(
      (element) =>
        element.getAttribute("aria-label") === label ||
        element.textContent?.trim() === label,
    ) ??
    controls.find((element) => element.textContent?.trim().startsWith(label));
  if (!found) throw new Error(`Missing ${label}`);
  return found;
};
const click = async (label: string) => {
  const target = button(label);
  await act(async () => target.click());
};

let view: MemoryViewData;
let corrections: Array<QueryInput<"memory.correct">>;
/** Resolves once the view has written this many corrections. */
interface Written {
  count: number;
  done: PromiseWithResolvers<void>;
}
let written: Written;
function corrected(count: number): Promise<void> {
  written = { count, done: Promise.withResolvers() } satisfies Written;
  if (corrections.length >= count) written.done.resolve();
  return written.done.promise;
}

describe("memory view", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    corrections = [];
    written = {
      count: Infinity,
      done: Promise.withResolvers(),
    } satisfies Written;
    view = {
      units: [
        unit({
          id: "posters",
          title: "Collects Swiss railway posters",
          saves: ["gone"],
          chats: ["chat-1"],
          contradicts: ["lisbon"],
        }),
        unit({
          id: "lisbon",
          title: "Studio is in Lisbon",
          scope: "project:studio",
        }),
        unit({
          id: "ada",
          kind: "entity",
          entityType: "person",
          title: "Ada Vale",
        }),
        unit({
          id: "ada-prints",
          title: "Ada Vale prints the launch posters",
          entities: ["ada"],
        }),
        unit({
          id: "old",
          title: "Book ships in March",
          staleAt: "2026-12-09T01:00:00.000Z",
        }),
      ],
      saves: [],
      chats: [{ id: "chat-1", title: "Poster hunting", fishId: "default" }],
      issues: 0,
    };
    bridge.use({
      query: {
        "memory.view": () => view,
        "memory.correct": (input) => {
          corrections.push(input);
          if (corrections.length >= written.count) written.done.resolve();
          return { ok: true };
        },
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryView />
          <Dialog.Host />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => expect(host.textContent).toContain("Everywhere"));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.replaceChildren();
  });

  it("lists memories in use by scope or entity and keeps retired ones apart", async () => {
    const groups = [...host.querySelectorAll("h3")].map((h) => h.textContent);
    expect(groups).toEqual(["Everywhere", "Project: studio", "Ada Vale"]);
    const adaGroup = [...host.querySelectorAll("section")].find(
      (section) => section.querySelector("h3")?.textContent === "Ada Vale",
    );
    expect(adaGroup?.textContent).toContain("Person");
    expect(adaGroup?.textContent).toContain(
      "Ada Vale prints the launch posters",
    );
    expect(host.textContent).not.toContain("Book ships in March");
    await click("Retired");
    expect(host.textContent).toContain("Book ships in March");
    expect(host.textContent).toContain("Stale");
  });

  it("shows a memory's Saves and chats, and writes each correction", async () => {
    await click("Collects Swiss railway posters");
    expect(host.textContent).toContain("A deleted Save");
    expect(host.textContent).toContain("Poster hunting");
    expect(host.textContent).toContain("Studio is in Lisbon");

    await click("Unlink Chat");
    await click("Memory Actions");
    await click("Confirm");
    await click("Memory Actions");
    await click("Forget");
    const confirm = await vi.waitFor(() => {
      const dialog = document.querySelector<HTMLElement>(
        '[role="alertdialog"], [role="dialog"]',
      );
      const forget = [...(dialog?.querySelectorAll("button") ?? [])].find(
        (element) => element.textContent?.trim() === "Forget",
      );
      if (!forget) throw new Error("The Forget dialog isn't open");
      return forget;
    });
    await act(async () => confirm.click());
    await corrected(3);
    expect(corrections).toEqual([
      { action: "unlink", id: "posters", link: "chat", target: "chat-1" },
      { action: "confirm", id: "posters" },
      { action: "forget", id: "posters" },
    ]);
  });

  it("lists contradictions and settles one with Confirm, which marks the other stale", async () => {
    await click("Contradictions");
    expect(host.textContent).toContain("Collects Swiss railway posters");
    expect(host.textContent).toContain("Studio is in Lisbon");
    await click("Confirm");
    await corrected(2);
    expect(corrections).toEqual([
      { action: "confirm", id: "posters" },
      { action: "stale", id: "lisbon" },
    ]);
  });

  it("merges a pair that says the same thing", async () => {
    await click("Contradictions");
    await click("They Say the Same Thing");
    await corrected(1);
    expect(corrections).toEqual([
      { action: "merge", id: "posters", from: "lisbon" },
    ]);
  });

  it("restores a retired memory", async () => {
    await click("Retired");
    await click("Book ships in March");
    await click("Memory Actions");
    await click("Restore");
    await corrected(1);
    expect(corrections).toEqual([{ action: "restore", id: "old" }]);
  });
});
