import { Dialog } from "@pond/ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { ChatActions } from "./chat-actions";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  bridge.use({
    query: {
      "clipboard.writeText": () => ({ ok: true }),
      "agent.exportChat": () => ({ ok: true }),
    },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
let setUps = 0;
async function render(
  disabled = false,
  chatId: string | null = "chat",
  onSetUpMemory?: () => void,
  onOpenMemory?: () => void,
) {
  await act(async () =>
    root.render(
      <>
        <ChatActions
          chatId={chatId}
          title="Notes"
          disabled={disabled}
          onSetUpMemory={onSetUpMemory}
          onOpenMemory={onOpenMemory}
          messages={
            chatId
              ? [
                  {
                    id: "message",
                    chatId,
                    role: "user",
                    content: "**Hello**",
                    metadata: null,
                  },
                ]
              : []
          }
        />
        <Dialog.Host />
      </>,
    ),
  );
}
async function openMenu() {
  const trigger = item("Fish Actions");
  if (!trigger) throw new Error("Missing Fish Actions");
  await act(async () => trigger.click());
}
function item(label: string) {
  return [
    ...document.querySelectorAll<HTMLButtonElement>("button[aria-label]"),
  ].find((element) => element.getAttribute("aria-label") === label);
}
function menuItem(label: string) {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (element) => element.textContent === label,
  );
}
it("places every chat action in one menu", async () => {
  await render();
  expect(host.querySelectorAll("button[aria-label]")).toHaveLength(1);
  await openMenu();
  expect(
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(
      (element) => element.textContent,
    ),
  ).toEqual(["Copy Conversation", "Export Markdown", "Clear Conversation"]);
});
it("offers Set Up Memory first in a fish chat's menu", async () => {
  setUps = 0;
  await render(false, null, () => {
    setUps += 1;
  });
  await openMenu();
  expect(
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(
      (element) => element.textContent,
    ),
  ).toEqual([
    "Set Up Memory",
    "Copy Conversation",
    "Export Markdown",
    "Clear Conversation",
  ]);
  await act(async () => menuItem("Set Up Memory")?.click());
  expect(setUps).toBe(1);
});
it("opens the memory view from a fish chat's menu", async () => {
  let opened = 0;
  await render(
    false,
    "chat",
    () => {},
    () => {
      opened += 1;
    },
  );
  await openMenu();
  expect(
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .map((element) => element.textContent)
      .slice(0, 2),
  ).toEqual(["Set Up Memory", "Open Memory"]);
  await act(async () => menuItem("Open Memory")?.click());
  expect(opened).toBe(1);
});
it("copies Markdown through the desktop clipboard operation", async () => {
  await render();
  await openMenu();
  await act(async () => menuItem("Copy Conversation")?.click());
  expect(window.pond.query).toHaveBeenCalledWith("clipboard.writeText", {
    text: "# Notes\n\n## You\n\n**Hello**\n\n",
  });
});
it.each([true, false])(
  "disables conversation actions while busy or before the first message (%s)",
  async (busy) => {
    await render(busy, busy ? "chat" : null);
    await openMenu();
    for (const label of [
      "Copy Conversation",
      "Export Markdown",
      "Clear Conversation",
    ]) {
      expect(menuItem(label)?.hasAttribute("data-disabled")).toBe(true);
    }
  },
);
it("requires confirmation before deleting and supports cancellation", async () => {
  await render();
  await openMenu();
  await act(async () => menuItem("Clear Conversation")?.click());
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "permanently deletes",
  );
  expect(window.pond.query).not.toHaveBeenCalled();
  await act(async () => item("Close")?.click());
  expect(window.pond.query).not.toHaveBeenCalled();
});
