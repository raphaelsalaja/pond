import type { ExcerptView } from "@shared/excerpt-contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { useExcerptViews, useSourceExcerpts } from "./use-excerpts";

function view(index: number): ExcerptView {
  const id = `01JD${String(index).padStart(22, "0")}`;
  return {
    excerpt: {
      id,
      version: 1,
      kind: "text",
      source: "note",
      asset: "note.md",
      sourceTitle: "Note",
      sourceSha256: null,
      capturedAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      actor: "user",
      comments: [],
      selector: {
        quote: { exact: "Words.", prefix: "", suffix: "" },
        position: { start: 0, end: 6 },
        heading: null,
      },
      body: "Words.",
    },
    state: "intact",
    match: null,
    sourceTitle: "Note",
  };
}

const ALL = Array.from({ length: 1205 }, (_, index) => view(index));

let host: HTMLDivElement;
let root: Root;

function Count() {
  return <output>{useSourceExcerpts("note").length}</output>;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  bridge.use({
    query: {
      "excerpts.list": (input) => {
        const offset = input?.offset ?? 0;
        return ALL.slice(offset, offset + (input?.limit ?? 200));
      },
    },
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Titles({ ids }: { ids: ReadonlyArray<string> }) {
  const { byId } = useExcerptViews(ids);
  return (
    <output>
      {ids.map((id) => byId.get(id)?.excerpt.body ?? "–").join(" ")}
    </output>
  );
}

it("keeps the Excerpts it has while a grown set of ids reads again", async () => {
  const [first, second] = [ALL[0], ALL[1]];
  if (!first || !second) throw new Error("Missing fixtures");
  const held: Array<() => void> = [];
  bridge.use({
    query: {
      "excerpts.getMany": ({ ids }) => {
        const views = ALL.filter((each) => ids.includes(each.excerpt.id));
        if (ids.length === 1) return views;
        return new Promise((resolve) => {
          held.push(() => resolve(views));
        });
      },
    },
  });
  await act(async () => root.render(<Titles ids={[first.excerpt.id]} />));
  expect(host.textContent).toBe("Words.");

  const both = [first.excerpt.id, second.excerpt.id];
  await act(async () => root.render(<Titles ids={both} />));
  expect(host.textContent).toBe("Words. –");

  await act(async () => held.shift()?.());
  expect(host.textContent).toBe("Words. Words.");
});

it("reads every Excerpt of a Save, past one page", async () => {
  await act(async () => root.render(<Count />));
  await act(async () => {});
  expect(host.textContent).toBe(String(ALL.length));
});
