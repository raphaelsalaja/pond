import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { INITIAL_ORGANIZATION, Organize } from ".";
import type { Organization } from ".";

/** The Style dropdown's trigger, once the panel is open. */
const style = () =>
  document.querySelector<HTMLElement>("[role='combobox'][aria-label='Style']");

/** The open popup's button named `name`, by its label or its text. */
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) =>
      node.getAttribute("aria-label") === name ||
      node.textContent?.trim() === name,
  );

/** Whether a button is turned off; a toolbar's stay focusable, so they say so with `aria-disabled`. */
const inert = (name: string) => {
  const node = button(name);
  return Boolean(
    node?.disabled || node?.getAttribute("aria-disabled") === "true",
  );
};

const DRAWN = { size: 128, inside: new Uint8Array(128 * 128).fill(1) };

describe("organize panel", () => {
  let root: Root;
  let host: HTMLDivElement;
  let value: Organization;

  const render = async () => {
    await act(async () =>
      root.render(
        <Organize
          value={value}
          disabled={false}
          onChange={(next) => {
            value = next;
          }}
        />,
      ),
    );
  };

  const open = async (start: Organization) => {
    value = start;
    await render();
    await act(async () =>
      host.querySelector<HTMLElement>("button[aria-label='Organize']")?.click(),
    );
  };

  const pick = async (label: string) => {
    await act(async () => style()?.click());
    await act(async () => {
      [...document.querySelectorAll<HTMLElement>("[role='option']")]
        .find((node) => node.textContent === label)
        ?.click();
    });
    await render();
  };

  const click = async (name: string) => {
    await act(async () => button(name)?.click());
    await render();
  };

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("shows Style as a dropdown in place of the Flat and 3D toggle", async () => {
    await open({ ...INITIAL_ORGANIZATION, depth: 6 });
    expect(style()?.textContent).toBe("3D");
    expect(document.querySelector("[role='group'][aria-label='Style']")).toBe(
      null,
    );
  });

  it("goes flat, then back to the depth it had", async () => {
    await open({ ...INITIAL_ORGANIZATION, depth: 6 });
    await pick("Flat");
    expect(value.depth).toBe(0);
    expect(style()?.textContent).toBe("Flat");
    expect(
      document.querySelector<HTMLInputElement>("input[aria-label='Depth']")
        ?.disabled,
    ).toBe(true);

    await pick("3D");
    expect(value.depth).toBe(6);
    expect(style()?.textContent).toBe("3D");
  });

  it("heads the Shape Creator with its title, Undo, Clear and Close, with nothing to undo or clear yet", async () => {
    await open(INITIAL_ORGANIZATION);
    await act(async () =>
      document
        .querySelector<HTMLElement>("[role='combobox'][aria-label='Shape']")
        ?.click(),
    );
    await act(async () => {
      [...document.querySelectorAll<HTMLElement>("[role='option']")]
        .find((node) => node.textContent === "Custom")
        ?.click();
    });
    await render();

    const toolbar = document.querySelector("[role='toolbar']");
    expect(toolbar?.getAttribute("aria-label")).toBe("Shape");
    expect(
      [...(toolbar?.querySelectorAll("button") ?? [])].map(
        (node) => node.getAttribute("aria-label") ?? node.textContent?.trim(),
      ),
    ).toEqual(["Undo", "Clear"]);
    expect(toolbar?.parentElement?.textContent).toContain("Shape Creator");
    expect(inert("Undo")).toBe(true);
    expect(inert("Clear")).toBe(true);
    expect(inert("Use Shape")).toBe(true);
    expect(inert("Upload Image")).toBe(false);
    expect(document.body.textContent).toContain(
      "Draw a shape, or upload an image.",
    );

    await click("Close Shape Creator");
    expect(style()).not.toBe(null);
    expect(value.figure).toBe("circle");
  });

  it("clears a drawn shape, and uses one", async () => {
    await open({ ...INITIAL_ORGANIZATION, figure: "custom", drawn: DRAWN });
    await click("Edit Custom Shape");
    expect(inert("Clear")).toBe(false);
    expect(inert("Use Shape")).toBe(false);
    expect(document.body.textContent).not.toContain("Draw a shape");

    await click("Use Shape");
    expect(value.drawn?.inside.every(Boolean)).toBe(true);
    expect(style()).not.toBe(null);

    await click("Edit Custom Shape");
    await click("Clear");
    expect(inert("Clear")).toBe(true);
    expect(inert("Use Shape")).toBe(true);
  });
});
