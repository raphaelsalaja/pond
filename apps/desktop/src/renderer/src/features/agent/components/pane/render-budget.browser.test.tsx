import { DEFAULT_PREFS } from "@pond/schema";
import { isHTMLElement } from "@pond/ui/dom";
import { agentStreamRequest } from "@shared/assistant";
import type { AgentStreamRequest } from "@shared/assistant";
import { DEFAULT_FISH_ID } from "@shared/fish-contracts";
import type { FishSummary } from "@shared/fish-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { assistant } from "@/features/agent/state/assistant";
import {
  agentStreamBridge,
  chatRow,
  messageRow,
} from "@/features/agent/state/assistant.test-harness";
import type { StreamReply } from "@/features/agent/state/assistant.test-harness";
import { bridge } from "@/shared/test/pond-bridge";
import { recordRenders } from "@/shared/test/render-count";
import { AgentPane } from "./";

const CHAT = "render-budget";

const SOURCES = [
  { id: "film", title: "Suspiria", url: "https://example.com", source: "web" },
];

const history = Array.from({ length: 12 }, (_, index) =>
  messageRow({
    id: `message-${index}`,
    chatId: CHAT,
    role: index % 2 ? "assistant" : "user",
    content: index % 2 ? `Reply **${index}** [1].` : `Question ${index}`,
    metadata: index % 2 ? { sources: SOURCES } : null,
  }),
);

const koi: FishSummary = {
  id: DEFAULT_FISH_ID,
  name: "Koi",
  color: "orange",
  species: "koi",
  instructions: "",
  scope: { folderIds: [], tags: [] },
  model: { provider: "openai", modelId: "model" },
  routines: [],
  lastRun: null,
  createdAt: 0,
  updatedAt: 0,
  activity: null,
  latest: null,
};

let rows = history;
let school = [koi];
let host: HTMLDivElement;
let root: Root;

async function open(reply: () => StreamReply = () => ({ text: "Done." })) {
  bridge.use({
    query: {
      "agent.chats": () => [chatRow(CHAT)],
      "agent.messages": () => rows,
      "fish.list": () => school,
      "fish.sections": () => [],
      "saves.getMany": () => [],
      "settings.getPrefs": () => ({
        ...DEFAULT_PREFS,
        /** Without the typed-out reveal, each chunk is one render. */
        preferences: { ...DEFAULT_PREFS.preferences, reduceMotion: "always" },
      }),
    },
    agentStream: agentStreamBridge(reply),
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AgentPane />
      </QueryClientProvider>,
    ),
  );
  await act(async () => assistant.openChat(CHAT));
  await vi.waitFor(() =>
    expect(host.querySelectorAll("article[data-role]")).toHaveLength(
      rows.length,
    ),
  );
}

beforeEach(() => {
  rows = history;
  school = [koi];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  assistant.setDraft("");
  assistant.newChat();
});

/** A reply whose chunks after the first wait for `next`. */
function chunkedReply(text: Array<string>) {
  const gates = text.slice(1).map(() => Promise.withResolvers<void>());
  let waiting = 0;
  let released = 0;
  return {
    text,
    waitForTextChunk: () => gates[waiting++]?.promise ?? Promise.resolve(),
    next: () => gates[released++]?.resolve(),
  };
}

function articles() {
  return [...host.querySelectorAll("article[data-role]")];
}

async function press(name: string) {
  const button = page.getByRole("button", { name }).element();
  if (!isHTMLElement(button)) throw new Error(`Missing ${name} button`);
  await act(async () => button.click());
}

it("typing a letter renders no message again", async () => {
  await open();
  const editor = page.getByRole("textbox", { name: "Message" });
  await expect.element(editor).toBeVisible();
  await act(async () => {
    const input = editor.element();
    if (isHTMLElement(input)) input.focus();
  });

  const renders = recordRenders();
  await act(async () => userEvent.keyboard("a"));
  await expect.element(editor).toHaveTextContent("a");

  expect(renders.count("ComposeArea")).toBeGreaterThan(0);
  expect(renders.count("AgentMessage")).toBe(0);
});

it("a streamed chunk renders only the reply it belongs to", async () => {
  const reply = chunkedReply(["One", " two", " three"]);
  await open(() => reply);
  let pending: Promise<void> = Promise.resolve();
  await act(async () => {
    assistant.setDraft("Count");
    pending = assistant.send("openai");
  });
  await vi.waitFor(() =>
    expect(articles().at(-1)?.textContent).toContain("One"),
  );

  const renders = recordRenders();
  await act(async () => reply.next());
  await vi.waitFor(() =>
    expect(articles().at(-1)?.textContent).toContain("One two"),
  );
  expect(renders.count("AgentMessage")).toBe(1);

  const typed = recordRenders();
  await act(async () => assistant.setDraft("Next"));
  expect(typed.count("AgentMessage")).toBe(0);

  await act(async () => {
    reply.next();
    await pending;
  });
});

it("settles a question once its answer is stored", async () => {
  rows = [
    ...history.slice(0, -1),
    messageRow({
      id: "asks",
      chatId: CHAT,
      content: "Which one?",
      metadata: {
        question: { question: "Pick one", options: ["Red", "Blue"] },
      },
    }),
  ];
  await open();
  await press("Blue");
  rows = [
    ...rows,
    messageRow({
      id: "answer",
      chatId: CHAT,
      role: "user",
      content: "Blue",
      metadata: { replyToQuestion: "asks" },
    }),
    messageRow({ id: "after", chatId: CHAT, content: "Blue it is." }),
  ];
  await press("Continue");
  await vi.waitFor(() => {
    expect(host.textContent).toContain("Blue it is.");
    expect(host.querySelector('[aria-label="Pick one"]')).not.toBeNull();
  });
  expect(host.textContent).not.toContain("Continue");
});

it("regenerates with the model picked after the reply rendered", async () => {
  await open();
  const sent = Promise.withResolvers<AgentStreamRequest>();
  bridge.use({
    query: {
      "agent.regenerate": () => ({
        ok: true,
        content: "Question 10",
        attachments: [],
        files: [],
      }),
    },
    agentStream: (body, receive) => {
      sent.resolve(agentStreamRequest.parse(body));
      return agentStreamBridge(() => ({ text: "Again." }))(body, receive);
    },
  });
  school = [{ ...koi, model: { provider: "anthropic", modelId: "other" } }];
  await act(async () => bridge.emit("onFish", { kind: "changed" }));
  await press("Retry");
  expect((await sent.promise).provider).toBe("anthropic");
});
