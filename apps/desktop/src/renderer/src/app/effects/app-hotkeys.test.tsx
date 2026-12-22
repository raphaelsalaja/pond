import { PrefsSchema } from "@pond/schema";
import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLibraryAt } from "@/app/test/library-router";
import {
  commandMenu,
  useCommandMenuOpen,
} from "@/features/library/state/command-menu";
import { libraryChrome } from "@/features/library/state/library-chrome";
import {
  libraryHeader,
  useViewPopover,
} from "@/features/library/state/library-header";
import {
  getViewState,
  searchAllSaves,
} from "@/features/library/state/view-store";
import { configureShortcuts } from "@/shared/lib/shortcuts";
import { bridge } from "@/shared/test/pond-bridge";
import { AppHotkeys } from "./app-hotkeys";
import { EditableHotkeyGuard } from "./editable-hotkey-guard";

function press(key: string, target: EventTarget = document) {
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    }),
  );
}

/** Resolves whether the key was taken, so an untaken Tab still moves focus. */
async function pressTab(target: HTMLElement): Promise<boolean> {
  await act(async () =>
    configureShortcuts({
      profile: "pond",
      overrides: { "view.sidebar": "Tab" },
    }),
  );
  const event = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
  });
  await act(async () => target.dispatchEvent(event));
  return event.defaultPrevented;
}

function PopoverProbe() {
  return <output data-popover={useViewPopover() ?? "closed"} />;
}

function SearchProbe() {
  return <output data-search={useCommandMenuOpen() ? "open" : "closed"} />;
}

async function pressBothSidebars() {
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "∫",
        code: "KeyB",
        metaKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const { sidebarOpen, detailsOpen } = libraryChrome.getState();
  return { sidebarOpen, detailsOpen };
}

function attr(name: string): string {
  return (
    document
      .querySelector(`output[data-${name}]`)
      ?.getAttribute(`data-${name}`) ?? "missing"
  );
}

describe("app hotkeys in text fields", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    bridge.use({
      query: { "settings.getPrefs": () => PrefsSchema.parse({}) },
      syncRunAll: async () => ({ ok: true }),
    });
    await openLibraryAt("/");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    libraryHeader.closePopover();
    commandMenu.close();
    if (!libraryChrome.getState().sidebarOpen) libraryChrome.toggleSidebar();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    configureShortcuts(PrefsSchema.parse({}).shortcuts);
    host.remove();
  });

  async function mount(field?: HTMLElement) {
    await act(async () => {
      root.render(
        <HotkeysProvider
          defaultOptions={{
            hotkey: { ignoreInputs: true },
            hotkeySequence: { ignoreInputs: true },
          }}
        >
          <EditableHotkeyGuard />
          <AppHotkeys />
          <PopoverProbe />
          <SearchProbe />
        </HotkeysProvider>,
      );
    });
    if (!field) return;
    host.append(field);
    field.focus();
    expect(document.activeElement).toBe(field);
  }

  it("toggles the sidebar when focus is not in a field", async () => {
    await mount();
    const open = libraryChrome.getState().sidebarOpen;
    await act(async () => press("["));
    expect(libraryChrome.getState().sidebarOpen).toBe(!open);
  });

  it("toggles the sidebar with Tab while a sidebar button has focus", async () => {
    const button = document.createElement("button");
    await mount(button);
    const open = libraryChrome.getState().sidebarOpen;
    expect(await pressTab(button)).toBe(true);
    expect(libraryChrome.getState().sidebarOpen).toBe(!open);
  });

  it("leaves Tab to a text field", async () => {
    const input = document.createElement("input");
    await mount(input);
    const open = libraryChrome.getState().sidebarOpen;
    expect(await pressTab(input)).toBe(false);
    expect(libraryChrome.getState().sidebarOpen).toBe(open);
  });

  it("leaves Tab to an open dialog", async () => {
    const button = document.createElement("button");
    await mount(button);
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    host.append(dialog);
    dialog.append(button);
    button.focus();
    const open = libraryChrome.getState().sidebarOpen;
    expect(await pressTab(button)).toBe(false);
    expect(libraryChrome.getState().sidebarOpen).toBe(open);
  });

  it("leaves Tab to a page without a sidebar", async () => {
    await openLibraryAt("/explore");
    const button = document.createElement("button");
    await mount(button);
    const open = libraryChrome.getState().sidebarOpen;
    expect(await pressTab(button)).toBe(false);
    expect(libraryChrome.getState().sidebarOpen).toBe(open);
  });

  it("does not toggle the sidebar while typing in an input", async () => {
    const input = document.createElement("input");
    await mount(input);
    const open = libraryChrome.getState().sidebarOpen;
    await act(async () => press("[", input));
    expect(libraryChrome.getState().sidebarOpen).toBe(open);
  });

  it("does not open view options while typing in a textarea", async () => {
    const field = document.createElement("textarea");
    await mount(field);
    await act(async () => press("v", field));
    expect(attr("popover")).toBe("closed");
  });

  it("does not toggle the sidebar while typing in a contenteditable", async () => {
    const field = document.createElement("div");
    field.contentEditable = "true";
    field.tabIndex = 0;
    field.setAttribute("role", "textbox");
    await mount(field);
    const open = libraryChrome.getState().sidebarOpen;
    await act(async () => press("[", field));
    expect(libraryChrome.getState().sidebarOpen).toBe(open);
  });

  it("does not run layout or view keys from a nested fish composer node", async () => {
    const field = document.createElement("div");
    field.setAttribute("role", "textbox");
    field.tabIndex = 0;
    const span = document.createElement("span");
    field.append(span);
    await mount(field);
    span.focus();
    const open = libraryChrome.getState().sidebarOpen;
    const layout = getViewState().layout;
    await act(async () => {
      press("1", span);
      press("v", span);
      press("d", span);
      press("y", span);
      press("o", span);
      press("i", span);
      press("x", span);
      press("g", span);
      press("l", span);
    });
    expect(libraryChrome.getState().sidebarOpen).toBe(open);
    expect(getViewState().layout).toBe(layout);
    expect(attr("popover")).toBe("closed");
  });

  it("lets the field handle typing keys before stopping window listeners", async () => {
    const input = document.createElement("input");
    const field: Array<string> = [];
    input.addEventListener("keydown", (event) => field.push(event.key));
    await mount(input);
    const seen: Array<string> = [];
    const onBubble = (event: KeyboardEvent) => {
      seen.push(event.key);
    };
    window.addEventListener("keydown", onBubble);
    await act(async () => {
      press("[", input);
      press("Enter", input);
    });
    window.removeEventListener("keydown", onBubble);
    expect(field).toEqual(["[", "Enter"]);
    expect(seen).toEqual([]);
  });

  it("opens search from a field", async () => {
    const input = document.createElement("input");
    await mount(input);
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "k",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(attr("search")).toBe("open");
  });

  it("focuses current-view search on Mod+F", async () => {
    const focusSearch = vi.spyOn(libraryHeader, "focusSearch");
    searchAllSaves({ kind: "folder", id: "design" });
    await mount();
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "f",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(focusSearch).toHaveBeenCalledOnce();
    expect(getViewState().searchAllView).toBeNull();
    expect(attr("search")).toBe("closed");
    focusSearch.mockRestore();
  });

  it("leaves search to a field that handled the shortcut", async () => {
    const input = document.createElement("input");
    input.addEventListener("keydown", (event) => event.preventDefault());
    await mount(input);
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "k",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(attr("search")).toBe("closed");
  });

  it("does not cycle layout while typing in an input", async () => {
    const input = document.createElement("input");
    await mount(input);
    const layout = getViewState().layout;
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "l",
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(getViewState().layout).toBe(layout);
  });

  it("does not run a global shortcut command while typing in an input", async () => {
    const input = document.createElement("input");
    await mount(input);
    const layout = getViewState().layout;
    await act(async () => bridge.emit("onShortcutAction", "view.layout-cycle"));
    expect(getViewState().layout).toBe(layout);
  });

  it("toggles details on the library without opening a save", async () => {
    await mount();
    libraryChrome.setDetailsOpen(true);
    const open = libraryChrome.getState().detailsOpen;
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "i",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(libraryChrome.getState().detailsOpen).toBe(!open);
  });

  it("hides both sidebars when either shows, then shows both", async () => {
    await mount();
    libraryChrome.setDetailsOpen(false);
    const hidden = { sidebarOpen: false, detailsOpen: false };
    expect(await pressBothSidebars()).toEqual(hidden);
    const shown = { sidebarOpen: true, detailsOpen: true };
    expect(await pressBothSidebars()).toEqual(shown);
    expect(await pressBothSidebars()).toEqual(hidden);
    await pressBothSidebars();
  });

  it("toggles only the sidebar on a page without Details", async () => {
    await openLibraryAt("/downloads");
    await mount();
    libraryChrome.setDetailsOpen(true);
    expect(await pressBothSidebars()).toEqual({
      sidebarOpen: false,
      detailsOpen: true,
    });
    expect(await pressBothSidebars()).toEqual({
      sidebarOpen: true,
      detailsOpen: true,
    });
  });

  it("leaves both sidebars as they are on a page that has neither", async () => {
    await openLibraryAt("/explore");
    await mount();
    const { sidebarOpen, detailsOpen } = libraryChrome.getState();
    expect(await pressBothSidebars()).toEqual({ sidebarOpen, detailsOpen });
  });

  it("runs a global shortcut command outside an input", async () => {
    await mount();
    const layout = getViewState().layout;
    await act(async () => bridge.emit("onShortcutAction", "view.layout-cycle"));
    expect(getViewState().layout).not.toBe(layout);
  });

  it("leaves layout, zoom, sort and View Options alone off the grid", async () => {
    await openLibraryAt("/sources");
    await mount();
    const before = getViewState();
    await act(async () => {
      press("2");
      press("v");
      press("y");
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "=",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      bridge.emit("onShortcutAction", "view.layout-cycle");
    });
    const after = getViewState();
    expect(after.layout).toBe(before.layout);
    expect(after.zoom).toBe(before.zoom);
    expect(after.sortDir).toBe(before.sortDir);
    expect(attr("popover")).toBe("closed");
  });

  it("does not focus a search field that a page does not have", async () => {
    const focusSearch = vi.spyOn(libraryHeader, "focusSearch");
    await openLibraryAt("/downloads");
    await mount();
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "f",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(focusSearch).not.toHaveBeenCalled();
    focusSearch.mockRestore();
  });

  it("changes the layout from the keyboard on the grid", async () => {
    await mount();
    const layout = getViewState().layout === "grid" ? "list" : "grid";
    await act(async () => press(layout === "grid" ? "2" : "4"));
    expect(getViewState().layout).toBe(layout);
  });
});
