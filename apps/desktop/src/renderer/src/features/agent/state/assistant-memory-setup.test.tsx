import { act } from "react";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { bridge } from "@/shared/test/pond-bridge";
import { assistant } from "./assistant";
import {
  chatRow,
  createAssistantHarness,
  messageRow,
} from "./assistant.test-harness";

const ShownSchema = z
  .object({
    chatId: z.string().nullable(),
    messages: z.array(z.string()),
    loading: z.boolean(),
  })
  .partial();

it("Set Up Memory opens a new chat where the fish explains the setup", async () => {
  const chats = [chatRow("earlier", "Earlier")];
  const started: Array<{ fishId?: string } | undefined> = [];
  bridge.use({
    query: {
      "agent.chats": () => chats,
      "agent.startMemorySetup": (input) => {
        started.push(input);
        const chat = chatRow("setup", "Set Up Memory");
        chats.unshift(chat);
        return chat;
      },
      "agent.messages": ({ chatId }) =>
        chatId === "setup"
          ? [
              messageRow({
                id: "opening",
                chatId,
                content: "Let's set up your memory.",
                metadata: { memorySetup: true },
              }),
            ]
          : [messageRow({ id: "old", chatId, content: "An answer" })],
    },
  });
  const harness = createAssistantHarness((state) => ({
    chatId: state.chatId,
    messages: state.messages.map((message) => message.content),
    loading: state.loading,
  }));
  const shown = () =>
    ShownSchema.parse(JSON.parse(harness.host.textContent || "{}"));
  await harness.mount();
  try {
    await act(async () => assistant.selectFish("koi"));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(shown().chatId).toBe("earlier");
    });
    await act(async () => assistant.startMemorySetup());
    expect(started).toEqual([{ fishId: "koi" }]);
    expect(shown()).toMatchObject({
      chatId: "setup",
      messages: ["Let's set up your memory."],
    });
  } finally {
    await harness.unmount();
  }
});
