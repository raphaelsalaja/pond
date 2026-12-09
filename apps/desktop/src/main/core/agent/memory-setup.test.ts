import { describe, expect, it } from "vitest";
import type { AssistantMetadata } from "../../../shared/assistant";
import {
  MEMORY_SETUP_FILES,
  MEMORY_SETUP_OPENING,
  memorySetupContext,
  memorySetupDependencies,
  startMemorySetup,
} from "./memory-setup";
import { copiesFrom, rememberSummary } from "./memory-tools";

describe("memory setup", () => {
  it("starts a chat whose opening fish message keeps the setup on", async () => {
    const created: Array<[string | undefined, string | null | undefined]> = [];
    const appended: Array<{
      chatId: string;
      role: string;
      content: string;
      metadata?: AssistantMetadata;
    }> = [];
    const chat = await startMemorySetup("librarian", {
      ...memorySetupDependencies,
      createChat: async (fishId, title) => {
        created.push([fishId, title]);
        return {
          id: "setup-chat",
          title: title ?? null,
          fishId: fishId ?? "default",
          createdAt: new Date(0),
          updatedAt: new Date(0),
        };
      },
      appendMessage: async (message) => {
        appended.push(message);
        return "opening";
      },
    });
    expect(chat.id).toBe("setup-chat");
    expect(created).toEqual([["librarian", "Set Up Memory"]]);
    expect(appended).toEqual([
      {
        chatId: "setup-chat",
        role: "assistant",
        content: MEMORY_SETUP_OPENING,
        metadata: { memorySetup: true },
      },
    ]);
  });

  it("asks for the three files, per-project notes and a list of contradictions", () => {
    const context = memorySetupContext([]);
    for (const file of MEMORY_SETUP_FILES) {
      expect(context).toContain(`${file.path} (kind ${file.kind}`);
    }
    expect(context).toContain("projects/<name>.md");
    expect(context).toContain("**Contradictions**");
    expect(context).toMatch(/don't average them/);
    expect(context).toMatch(/never copy it/);
    expect(context).not.toMatch(/already exist/);
  });

  it("names the memory files a Library already has, so the fish doesn't propose them again", () => {
    expect(memorySetupContext(["Context.md", "projects/pond.md"])).toContain(
      "already exist; don't propose them again: Context.md, projects/pond.md",
    );
  });
});

it("names the file a drafted memory writes, without its heading", () => {
  expect(
    rememberSummary(
      "# Voice\n\nPlain British English.\nShort sentences.",
      "Voice.md",
    ),
  ).toBe("Write Voice.md: Plain British English. Short sentences");
  expect(rememberSummary("Deploys wait for the native tests.")).toBe(
    "Remember: Deploys wait for the native tests",
  );
});

describe("imported memory exports", () => {
  const exported =
    "Memory from another assistant. The user is a product designer who builds a local-first app for saving references, prefers terse replies with no preamble, and writes in plain British English without exclamation marks.";

  it("counts a memory that repeats twenty words of an export as copied", () => {
    expect(
      copiesFrom(
        "# Voice\n\nThe user is a product designer who builds a local-first app for saving references, prefers terse replies with no preamble, and writes in plain British English.",
        [exported],
      ),
    ).toBe(true);
  });

  it("lets a memory distill the same facts in its own words", () => {
    expect(
      copiesFrom(
        "# Voice\n\nWrites plain British English: short, direct, no exclamation marks. Wants replies without a preamble.",
        [exported],
      ),
    ).toBe(false);
    expect(copiesFrom(exported, [])).toBe(false);
  });
});
