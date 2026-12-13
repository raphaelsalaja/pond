import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { bridge } from "@/shared/test/pond-bridge";
import { SaveDetailPage } from ".";

function noteSave(partial: Partial<Save> = {}): Save {
  const save = normalise(
    SavePatchSchema.parse({
      id: "note",
      source: "local",
      sourceId: "note",
      url: "pond:local/note",
      title: null,
      description: null,
      mediaType: "text",
      files: [],
      tags: [],
      ...partial,
    }),
  );
  if (!save) {
    throw new Error("Fixture must produce a save");
  }
  return save;
}

describe("SaveDetailPage", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    pool.clear();
    bridge.use({
      tx: async () => {},
      machinePace: async () => ({ thermal: "nominal", onBattery: false }),
      query: {
        "saves.readNote": ({ id }) => ({
          ok: true,
          markdown: pool.get(id)?.description ?? "",
          frontmatter: "",
          path: null,
          revision: null,
        }),
        "saves.writeNote": () => ({ ok: true, revision: null }),
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
        "saves.getMany": () => [],
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    pool.clear();
  });

  it("puts the caret in a new Note's title", async () => {
    pool.upsert(noteSave());
    await act(async () => root.render(<SaveDetailPage id="note" />));
    const title = host.querySelector<HTMLInputElement>(
      'input[aria-label="Title"]',
    );
    expect(title).not.toBeNull();
    expect(document.activeElement).toBe(title);
  });

  it("focuses the page for a Note that already has text", async () => {
    pool.upsert(noteSave({ title: "Weekly review", description: "Plan" }));
    await act(async () => root.render(<SaveDetailPage id="note" />));
    const page = host.querySelector<HTMLElement>("[data-save-details]");
    expect(page).not.toBeNull();
    expect(document.activeElement).toBe(page);
  });
});
