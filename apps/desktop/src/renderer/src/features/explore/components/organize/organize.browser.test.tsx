import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { INITIAL_ORGANIZATION, Organize } from ".";
import type { Organization } from ".";

/** The Style dropdown's trigger, once the panel is open. */
const style = () =>
  document.querySelector<HTMLElement>("[role='combobox'][aria-label='Style']");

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

  const pick = async (label: string) => {
    await act(async () => style()?.click());
    await act(async () => {
      [...document.querySelectorAll<HTMLElement>("[role='option']")]
        .find((node) => node.textContent === label)
        ?.click();
    });
    await render();
  };

  beforeEach(async () => {
    value = { ...INITIAL_ORGANIZATION, depth: 6 };
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await render();
    await act(async () =>
      host.querySelector<HTMLElement>("button[aria-label='Organize']")?.click(),
    );
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("shows Style as a dropdown in place of the Flat and 3D toggle", () => {
    expect(style()?.textContent).toBe("3D");
    expect(document.querySelector("[role='group'][aria-label='Style']")).toBe(
      null,
    );
  });

  it("goes flat, then back to the depth it had", async () => {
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
});
