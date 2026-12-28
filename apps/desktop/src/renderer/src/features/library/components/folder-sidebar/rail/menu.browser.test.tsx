import { PrefsSchema } from "@pond/schema";
import type { MenuItemSpec } from "@pond/ui";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPrefsSnapshot, savePrefsSection } from "@/shared/state/prefs";
import { createFolderSidebarHarness } from "../test-harness";
import { HIDEABLE_RAIL_ITEMS, railMenuItems } from "./menu";

const LABELS = {
  fish: "Fish",
  canvases: "Canvases",
  explore: "Explore",
  inbox: "Inbox",
  tags: "Tags",
  sources: "Sources",
  downloads: "Downloads",
};

function labels(items: Array<MenuItemSpec>): Array<unknown> {
  return items.flatMap((item) => ("label" in item ? [item.label] : []));
}

function action(items: Array<MenuItemSpec>, label: string): () => void {
  const match = items.find((item) => "label" in item && item.label === label);
  if (!match || !("onClick" in match) || !match.onClick) {
    throw new Error(`Missing action: ${label}`);
  }
  return match.onClick;
}

function submenu(
  items: Array<MenuItemSpec>,
  label: string,
): Extract<MenuItemSpec, { type: "submenu" }> {
  const match = items.find(
    (item) => item.type === "submenu" && item.label === label,
  );
  if (match?.type !== "submenu") {
    throw new Error(`Missing submenu: ${label}`);
  }
  return match;
}

describe("railMenuItems", () => {
  const defaults = PrefsSchema.parse({}).sidebar;

  function build(
    item: string | undefined,
    sidebar = defaults,
    patch: (next: Partial<typeof defaults>) => void = () => {},
  ) {
    return railMenuItems({
      item,
      labels: LABELS,
      sidebar,
      patch,
      customize: () => {},
    });
  }

  it("shows every rail item by default", () => {
    expect(defaults.sections.explore).toBe(true);
    expect(submenu(build(undefined), "Show Hidden").disabled).toBe(true);
  });

  it.each(HIDEABLE_RAIL_ITEMS)("offers to hide %s", (item) => {
    expect(labels(build(item))[0]).toBe(`Hide ${LABELS[item]}`);
  });

  it("keeps Library and the rail's empty space free of Hide", () => {
    for (const item of ["library", undefined]) {
      expect(labels(build(item))).toEqual(["Show Hidden", "Customize Sidebar"]);
    }
  });

  it("hides a page through its sidebar destination", () => {
    const patch = vi.fn();
    action(build("tags", defaults, patch), "Hide Tags")();
    expect(patch).toHaveBeenCalledWith({
      destinations: { ...defaults.destinations, tags: false },
    });
  });

  it("hides Explore and a section through the sidebar's sections", () => {
    const patch = vi.fn();
    action(build("explore", defaults, patch), "Hide Explore")();
    expect(patch).toHaveBeenLastCalledWith({
      sections: { ...defaults.sections, explore: false },
    });
    action(build("fish", defaults, patch), "Hide Fish")();
    expect(patch).toHaveBeenLastCalledWith({
      sections: { ...defaults.sections, fish: false },
    });
  });

  it("lists hidden rail items and brings them back", () => {
    const patch = vi.fn();
    const sidebar = {
      ...defaults,
      sections: { ...defaults.sections, explore: false },
      destinations: {
        ...defaults.destinations,
        inbox: false,
        untagged: false,
      },
    };
    const hidden = submenu(build(undefined, sidebar, patch), "Show Hidden");
    expect(hidden.disabled).toBe(false);
    expect(labels(hidden.items)).toEqual(["Explore", "Inbox", "Show All"]);

    action(hidden.items, "Explore")();
    expect(patch).toHaveBeenLastCalledWith({
      sections: { ...sidebar.sections, explore: true },
    });

    action(hidden.items, "Show All")();
    expect(patch).toHaveBeenLastCalledWith({
      sections: { ...sidebar.sections, explore: true },
      destinations: { ...sidebar.destinations, inbox: true },
    });
  });
});

async function rightClick(target: Element) {
  await act(async () => {
    target.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 12,
        clientY: 200,
      }),
    );
  });
}

function menuLabels(): Array<string> {
  return [...document.querySelectorAll('[role="menuitem"]')].map(
    (item) => item.textContent?.trim() ?? "",
  );
}

describe("rail menu", () => {
  const harness = createFolderSidebarHarness();

  beforeEach(() => harness.setup());
  afterEach(() => harness.cleanup());

  function railItem(label: string): Element | null {
    return harness.host.querySelector(`nav [aria-label="${label}"]`);
  }

  function shown(label: string): Element {
    const item = railItem(label);
    if (!item) {
      throw new Error(`Missing rail item: ${label}`);
    }
    return item;
  }

  it.each(["Explore", "Tags", "Fish"])(
    "hides %s from its right-click menu",
    async (label) => {
      await harness.mount();
      await rightClick(shown(label));
      await act(async () => harness.menuItem(`Hide ${label}`).click());
      await vi.waitFor(() => expect(railItem(label)).toBeNull());
    },
  );

  it("saves a hidden Explore to the sidebar settings", async () => {
    await harness.mount();
    await rightClick(shown("Explore"));
    await act(async () => harness.menuItem("Hide Explore").click());
    await vi.waitFor(() =>
      expect(getPrefsSnapshot()?.sidebar.sections.explore).toBe(false),
    );
  });

  it("offers no Hide on Library", async () => {
    await harness.mount();
    await rightClick(shown("Library"));
    expect(menuLabels()).toEqual(["Show Hidden", "Customize Sidebar"]);
  });

  it("opens Customize Sidebar from the rail's empty space", async () => {
    await savePrefsSection("sidebar", {
      sections: { ...PrefsSchema.parse({}).sidebar.sections, explore: false },
    });
    await harness.mount();
    expect(railItem("Explore")).toBeNull();
    await rightClick(shown("Section"));
    expect(menuLabels()).toEqual(["Show Hidden", "Customize Sidebar"]);
    await act(async () => harness.menuItem("Customize Sidebar").click());
    const dialog = await vi.waitFor(() => {
      const node = document.querySelector('[role="dialog"]');
      if (!node) throw new Error("Missing dialog");
      return node;
    });
    const explore = [...dialog.querySelectorAll("label")].find(
      (node) => node.textContent === "Explore",
    );
    if (!explore) {
      throw new Error("Missing Explore option");
    }
    await act(async () => explore.click());
    await vi.waitFor(() => expect(railItem("Explore")).not.toBeNull());
  });
});
