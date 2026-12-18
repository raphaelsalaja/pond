import { PrefsSchema } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { saveSplit } from "@/features/saves/navigation";
import { savePrefsSection } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import {
  SAVE_SPLIT_MIN_WIDTH,
  SaveSplitPane,
  useSaveSplitMemory,
} from "./index";

/** The row the viewer shares with the grid. */
const ROW_WIDTH = 1000;
/** What the grid keeps beside the widest viewer. */
const GRID_MIN_WIDTH = 280;

type Viewer = Prefs["viewer"];

/** The Library page's part in it: the grid, the pane beside it, and the memory that restores both. */
function Library() {
  useSaveSplitMemory();
  return (
    <div data-slot="center">
      <div style={{ display: "flex", width: ROW_WIDTH, height: 600 }}>
        <div style={{ flex: 1 }}>Grid</div>
        <SaveSplitPane>
          <p>Viewer</p>
        </SaveSplitPane>
      </div>
    </div>
  );
}

function pane(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-save-split]");
}

function paneWidth(): number | undefined {
  return pane()?.getBoundingClientRect().width;
}

function edge(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[role="separator"][aria-label="Resize Viewer"]',
  );
}

describe("save split", () => {
  let host: HTMLDivElement;
  let root: Root;
  /** The app's remembered viewer settings, as its settings file holds them. */
  let viewer: Viewer;

  async function mount(): Promise<void> {
    root = createRoot(host);
    await act(async () => root.render(<Library />));
  }

  /** Closes the window and opens it again: nothing survives but the app's settings. */
  async function restart(): Promise<void> {
    await act(async () => root.unmount());
    saveSplit.setLayout("off");
    saveSplit.setLast("side");
    saveSplit.setWidth(null);
    await mount();
  }

  beforeEach(async () => {
    saveSplit.setLayout("off");
    saveSplit.setLast("side");
    saveSplit.setWidth(null);
    viewer = PrefsSchema.parse({}).viewer;
    bridge.use({
      tx: async () => {},
      query: {
        "settings.getPrefs": () => PrefsSchema.parse({ viewer }),
        "settings.setPrefs": (input = {}) => {
          viewer = { ...viewer, ...input.viewer };
          return { ok: true, prefs: PrefsSchema.parse({ viewer }) };
        },
      },
    });
    await savePrefsSection("viewer", {
      splitLayout: "off",
      splitLastLayout: "side",
      splitWidth: null,
    });
    host = document.createElement("div");
    document.body.append(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    saveSplit.setLayout("off");
    saveSplit.setLast("side");
    saveSplit.setWidth(null);
  });

  it("starts at half the row and keeps the grid a column of cards", async () => {
    await mount();
    expect(paneWidth()).toBe(ROW_WIDTH / 2);

    edge()?.focus();
    await userEvent.keyboard("{End}");
    await vi.waitFor(() =>
      expect(paneWidth()).toBe(ROW_WIDTH - GRID_MIN_WIDTH),
    );
    await userEvent.keyboard("{Home}");
    await vi.waitFor(() => expect(paneWidth()).toBe(SAVE_SPLIT_MIN_WIDTH));
    expect(edge()?.getAttribute("aria-valuemax")).toBe(
      String(ROW_WIDTH - GRID_MIN_WIDTH),
    );
  });

  it("publishes its width for the viewer's tools in the header", async () => {
    await mount();
    const center = host.querySelector<HTMLElement>('[data-slot="center"]');
    await vi.waitFor(() =>
      expect(center?.style.getPropertyValue("--save-split-width")).toBe(
        `${ROW_WIDTH / 2}px`,
      ),
    );
  });

  it("brings back the layout and the pane's width after a restart", async () => {
    await mount();
    await act(async () => saveSplit.toggle());
    /** The edge sits on the pane's left, so moving it left widens the pane. */
    edge()?.focus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await vi.waitFor(() => expect(paneWidth()).toBe(ROW_WIDTH / 2 + 20));
    await vi.waitFor(() =>
      expect(viewer).toMatchObject({
        splitLayout: "side",
        splitWidth: ROW_WIDTH / 2 + 20,
      }),
    );

    await restart();
    await vi.waitFor(() => expect(saveSplit.layout()).toBe("side"));
    expect(saveSplit.width()).toBe(ROW_WIDTH / 2 + 20);
    await vi.waitFor(() => expect(paneWidth()).toBe(ROW_WIDTH / 2 + 20));
  });

  it("turns back on with the layout it was last in", async () => {
    await mount();
    await act(async () => saveSplit.setLayout("filmstrip"));
    await act(async () => saveSplit.toggle());
    expect(saveSplit.layout()).toBe("off");
    await vi.waitFor(() =>
      expect(viewer).toMatchObject({
        splitLayout: "off",
        splitLastLayout: "filmstrip",
      }),
    );

    await restart();
    await vi.waitFor(() => expect(saveSplit.last()).toBe("filmstrip"));
    await act(async () => saveSplit.toggle());
    expect(saveSplit.layout()).toBe("filmstrip");
  });
});
