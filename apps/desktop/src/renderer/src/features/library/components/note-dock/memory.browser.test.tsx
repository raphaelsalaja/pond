import { PrefsSchema } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import type { WireSave } from "@shared/wire";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { noteDock } from "@/features/saves/navigation";
import { ensureSaves } from "@/features/saves/pool";
import { pool } from "@/features/saves/state/pool";
import { savePrefsSection } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import {
  NOTE_DOCK_MIN_WIDTH,
  NoteDock,
  preloadDockedNote,
  useNoteDockMemory,
} from "./index";

/** The row the pane shares with the Library, so half of it is 500 pixels. */
const ROW_WIDTH = 1000;

function note(id: string, title: string): WireSave {
  return wireSave({
    id,
    source: "local",
    sourceId: id,
    url: `pond:local/${id}`,
    title,
    description: `${title} body`,
    mediaType: "text",
    files: [],
    tags: [],
  });
}

function photo(id: string): WireSave {
  return wireSave({
    id,
    source: "local",
    sourceId: id,
    url: `pond:local/${id}`,
    title: "Photo",
    mediaType: "image",
    files: [
      {
        kind: "original",
        path: "photo.png",
        mimeType: "image/png",
        sha256: "abcdef1234567890",
        size: 10,
      },
    ],
    tags: [],
  });
}

/** The Library page's part in it: the pane, and the memory that restores it. */
function Library() {
  useNoteDockMemory();
  return (
    <div style={{ display: "flex", width: ROW_WIDTH, height: 600 }}>
      <div style={{ flex: 1 }}>Grid</div>
      <NoteDock />
    </div>
  );
}

function pane(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-note-dock]");
}

function paneTitle(): string | undefined {
  return pane()?.querySelector<HTMLInputElement>('input[aria-label="Title"]')
    ?.value;
}

function edge(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[role="separator"][aria-label="Resize Note"]',
  );
}

function paneWidth(): number | undefined {
  return pane()?.getBoundingClientRect().width;
}

describe("note dock memory", () => {
  let host: HTMLDivElement;
  let root: Root;
  /** This Library's remembered dock, as its settings file holds it. */
  let library: Prefs["noteDock"];
  /** The Saves this Library still has. */
  let rows: Map<string, WireSave>;
  let writes: number;

  async function mount(): Promise<void> {
    /** The editor loads on demand; a cold first import outlasts the default wait on CI. */
    await preloadDockedNote();
    root = createRoot(host);
    await act(async () => root.render(<Library />));
  }

  /** Closes the window and opens it again: nothing survives but the Library's settings. */
  async function restart(): Promise<void> {
    await act(async () => root.unmount());
    noteDock.undock();
    noteDock.setWidth(null);
    pool.clear();
    await mount();
  }

  /** Sets what the Library remembers, as an earlier session left it. */
  async function remembered(state: Prefs["noteDock"]): Promise<void> {
    await savePrefsSection("noteDock", state);
    writes = 0;
  }

  beforeEach(async () => {
    pool.clear();
    noteDock.undock();
    noteDock.setWidth(null);
    library = { noteId: null, width: null };
    rows = new Map([["a", note("a", "Draft")]]);
    writes = 0;
    bridge.use({
      tx: async () => {},
      query: {
        "settings.getPrefs": () => PrefsSchema.parse({ noteDock: library }),
        "settings.setPrefs": (input = {}) => {
          writes += 1;
          library = { ...library, ...input.noteDock };
          return { ok: true, prefs: PrefsSchema.parse({ noteDock: library }) };
        },
        "saves.getMany": ({ ids }) =>
          ids.flatMap((id) => {
            const row = rows.get(id);
            return row ? [row] : [];
          }),
        "saves.readNote": ({ id }) => ({
          ok: true,
          markdown: rows.get(id)?.description ?? "",
          frontmatter: "",
          path: null,
          revision: null,
        }),
        "saves.writeNote": () => ({ ok: true, revision: null }),
        "saves.retitleNote": () => ({ ok: true }),
        "saves.ensureTextCover": () => ({ ok: true, captured: 0 }),
      },
    });
    await remembered({ noteId: null, width: null });
    host = document.createElement("div");
    document.body.append(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    noteDock.undock();
    noteDock.setWidth(null);
    pool.clear();
  });

  it("brings back the docked Note and its width after a restart", async () => {
    await mount();
    expect(pane()).toBeNull();

    await ensureSaves(["a"]);
    await act(async () => noteDock.dock("a"));
    await vi.waitFor(() => expect(paneTitle()).toBe("Draft"));
    expect(paneWidth()).toBe(400);

    /** The edge sits on the pane's left, so moving it left widens the pane. */
    edge()?.focus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await vi.waitFor(() => expect(paneWidth()).toBe(420));
    await vi.waitFor(() =>
      expect(library).toEqual({ noteId: "a", width: 420 }),
    );

    await restart();
    await vi.waitFor(() => expect(paneTitle()).toBe("Draft"));
    expect(noteDock.get()).toBe("a");
    expect(paneWidth()).toBe(420);
    expect(edge()?.getAttribute("aria-valuenow")).toBe("420");
    expect(library).toEqual({ noteId: "a", width: 420 });
  });

  it("keeps the width between a writing measure and half the row", async () => {
    await mount();
    await ensureSaves(["a"]);
    await act(async () => noteDock.dock("a"));
    await vi.waitFor(() => expect(edge()).not.toBeNull());

    edge()?.focus();
    await userEvent.keyboard("{End}");
    await vi.waitFor(() => expect(paneWidth()).toBe(ROW_WIDTH / 2));
    await userEvent.keyboard("{ArrowLeft}");
    expect(paneWidth()).toBe(ROW_WIDTH / 2);
    await userEvent.keyboard("{Home}");
    await vi.waitFor(() => expect(paneWidth()).toBe(NOTE_DOCK_MIN_WIDTH));
    await vi.waitFor(() =>
      expect(library).toEqual({ noteId: "a", width: NOTE_DOCK_MIN_WIDTH }),
    );
    expect(edge()?.getAttribute("aria-valuemin")).toBe(
      String(NOTE_DOCK_MIN_WIDTH),
    );
    expect(edge()?.getAttribute("aria-valuemax")).toBe(String(ROW_WIDTH / 2));
  });

  it("forgets the Note once it is undocked", async () => {
    await remembered({ noteId: "a", width: 450 });
    await mount();
    await vi.waitFor(() => expect(paneTitle()).toBe("Draft"));
    expect(writes).toBe(0);

    await act(async () => noteDock.undock());
    await vi.waitFor(() =>
      expect(library).toEqual({ noteId: null, width: 450 }),
    );

    await restart();
    await vi.waitFor(() => expect(noteDock.width()).toBe(450));
    expect(noteDock.get()).toBeNull();
    expect(pane()).toBeNull();
  });

  it("restores nothing docked when the remembered Note is gone", async () => {
    rows.delete("a");
    await remembered({ noteId: "a", width: 450 });
    await mount();

    await vi.waitFor(() =>
      expect(library).toEqual({ noteId: null, width: 450 }),
    );
    expect(noteDock.get()).toBeNull();
    expect(pane()).toBeNull();
  });

  it("restores nothing docked when the remembered Save is no longer a Note", async () => {
    rows.set("a", photo("a"));
    await remembered({ noteId: "a", width: null });
    await mount();

    await vi.waitFor(() =>
      expect(library).toEqual({ noteId: null, width: null }),
    );
    expect(noteDock.get()).toBeNull();
    expect(pane()).toBeNull();
  });
});
