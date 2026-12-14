import type {
  ExcerptChange,
  ExcerptQueryInputs,
  ExcerptView,
} from "@shared/excerpt-contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { ExcerptPanel } from ".";

const ID = "01JD0000000000000000000000";
const COMMENT = "01JD0000000000000000000001";

function view(): ExcerptView {
  return {
    excerpt: {
      id: ID,
      version: 1,
      kind: "text",
      source: "a",
      asset: "note.md",
      sourceTitle: "Field Notes",
      sourceSha256: "0".repeat(64),
      capturedAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      actor: "user",
      comments: [
        {
          id: COMMENT,
          at: "2026-12-02T00:00:00.000Z",
          text: "Which cohorts?",
          quote: { exact: "every cohort", prefix: "", suffix: "" },
        },
      ],
      selector: {
        quote: { exact: "The effect held.", prefix: "", suffix: "" },
        position: { start: 0, end: 16 },
        heading: null,
      },
      body: "The effect held across every cohort.",
    },
    state: "intact",
    match: null,
    sourceTitle: "Field Notes",
  };
}

function changed(): ExcerptChange {
  return { ok: true, excerpt: view(), token: "t" };
}

let host: HTMLDivElement;
let root: Root;
type CommentCall =
  | ["excerpts.comment", ExcerptQueryInputs["excerpts.comment"]]
  | ["excerpts.editComment", ExcerptQueryInputs["excerpts.editComment"]]
  | ["excerpts.deleteComment", ExcerptQueryInputs["excerpts.deleteComment"]];
const calls: Array<CommentCall> = [];

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  calls.length = 0;
  bridge.use({
    query: {
      "excerpts.comment": (input) => {
        calls.push(["excerpts.comment", input]);
        return changed();
      },
      "excerpts.editComment": (input) => {
        calls.push(["excerpts.editComment", input]);
        return changed();
      },
      "excerpts.deleteComment": (input) => {
        calls.push(["excerpts.deleteComment", input]);
        return changed();
      },
    },
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function type(field: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function button(label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent) === label,
  );
  if (!found) throw new Error(`No ${label} button`);
  return found;
}

it("shows each comment with the phrase it is pinned to", async () => {
  await act(async () => root.render(<ExcerptPanel view={view()} />));
  const comments = host.querySelector('[aria-label="Comments"] li');
  expect(comments?.querySelector("blockquote")?.textContent).toBe(
    "“every cohort”",
  );
  expect(comments?.textContent).toContain("Which cohorts?");
});

it("pins a new comment to the phrase selected in the snapshot", async () => {
  await act(async () => root.render(<ExcerptPanel view={view()} />));
  const text = [...host.querySelectorAll("p")].find((item) =>
    item.textContent?.includes("The effect held"),
  )?.firstChild;
  if (!text) throw new Error("No snapshot text");
  await act(async () => {
    const range = document.createRange();
    range.setStart(text, 4);
    range.setEnd(text, 10);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
  expect(host.textContent).toContain("On “effect”");

  const field = host.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Add a comment"]',
  );
  if (!field) throw new Error("No composer");
  await type(field, "  Name the effect.  ");
  await act(async () => button("Comment").click());

  expect(calls).toEqual([
    [
      "excerpts.comment",
      {
        id: ID,
        text: "Name the effect.",
        quote: { exact: "effect", prefix: "", suffix: "" },
      },
    ],
  ]);
  expect(field.value).toBe("");
  expect(host.textContent).not.toContain("On “effect”");
});

it("edits and deletes a comment", async () => {
  await act(async () => root.render(<ExcerptPanel view={view()} />));
  await act(async () => button("Edit Comment").click());
  const field = host.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Comment"]',
  );
  if (!field) throw new Error("No editor");
  await type(field, "Which groups?");
  await act(async () => button("Save").click());
  await act(async () => button("Delete Comment").click());

  expect(calls).toEqual([
    [
      "excerpts.editComment",
      { id: ID, commentId: COMMENT, text: "Which groups?" },
    ],
    ["excerpts.deleteComment", { id: ID, commentId: COMMENT }],
  ]);
});
