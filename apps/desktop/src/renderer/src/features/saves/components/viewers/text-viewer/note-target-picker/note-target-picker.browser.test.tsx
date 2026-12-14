import type { QueryInput } from "@shared/query-contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { bridge } from "@/shared/test/pond-bridge";
import { NoteTargetPicker } from ".";
import type { NoteTarget } from ".";
import { setNoteLocked } from "../locked-notes";

function note(id: string, title: string | null): Save {
  const save = normalise(
    SavePatchSchema.parse({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      title,
      description: null,
      mediaType: "text",
      files: [],
      tags: [],
    }),
  );
  if (!save) throw new Error("Fixture must produce a save");
  return save;
}

let host: HTMLDivElement;
let root: Root;
let requests: Array<QueryInput<"saves.queryPage">>;
let picked: Array<NoteTarget>;
let closed: number;

beforeEach(async () => {
  pool.clear();
  for (const save of [
    note("source", "Source"),
    note("plans", "Plans"),
    note("locked", "Reference"),
    note("blank", null),
  ]) {
    pool.upsert(save);
  }
  setNoteLocked("locked", true);
  requests = [];
  picked = [];
  closed = 0;
  bridge.use({
    query: {
      "saves.queryPage": (input) => {
        requests.push(input);
        const ids = input.keywords
          ? ["plans"]
          : ["source", "plans", "locked", "blank"];
        return {
          ids,
          total: ids.length,
          nextCursor: null,
          libraryId: "library",
          revision: 1,
        };
      },
    },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <NoteTargetPicker
        sourceId="source"
        count={2}
        onPick={(target) => picked.push(target)}
        onClose={() => {
          closed += 1;
        }}
      />,
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setNoteLocked("locked", false);
  pool.clear();
});

function control(label: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[aria-label="${label}"]`,
  );
  if (!element) throw new Error(`Missing control ${label}`);
  return element;
}

function rows(): Array<HTMLElement> {
  return [...control("Notes").querySelectorAll<HTMLElement>('[role="option"]')];
}

async function press(key: string) {
  await act(async () => {
    control("Search Notes").dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}

it("lists other local Notes, most recently edited first, with the search focused", async () => {
  expect(control("Move 2 Blocks to Note").getAttribute("role")).toBe("dialog");
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  expect(document.activeElement).toBe(control("Search Notes"));
  expect(requests[0]).toMatchObject({
    scope: { notes: true, source: "local" },
    sortKey: "editedAt",
    sortDir: "desc",
  });
  expect(rows().map((row) => row.textContent)).toEqual([
    expect.stringContaining("Plans"),
    expect.stringContaining("Reference"),
    expect.stringContaining("Untitled"),
  ]);
});

it("shows a Note with Lock Editing on but won't move blocks into it", async () => {
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  const locked = rows()[1];
  expect(locked?.getAttribute("aria-disabled")).toBe("true");
  expect(locked?.textContent).toContain("Locked");
  await act(async () => locked?.click());
  expect(picked).toEqual([]);
});

it("searches titles and body text and picks the highlighted Note with Enter", async () => {
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  const search = control("Search Notes");
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setValue?.call(search, "launch");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(requests.at(-1)).toMatchObject({ keywords: "launch" });
  await press("Enter");
  expect(picked).toEqual([
    expect.objectContaining({ id: "plans", title: "Plans", locked: false }),
  ]);
});

it("closes on Escape without picking", async () => {
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  await press("Escape");
  await vi.waitFor(() => expect(closed).toBe(1));
  expect(picked).toEqual([]);
});
