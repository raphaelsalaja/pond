import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { RangeValue } from "./";

const setInputValue = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  "value",
)?.set;

function type(field: HTMLInputElement, text: string) {
  setInputValue?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function press(field: HTMLInputElement, key: string) {
  field.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

async function renderValue(saved: Array<number>) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <RangeValue
        aria-label="Interface Zoom"
        min={50}
        max={200}
        value={100}
        onValueChange={(next) => saved.push(next)}
      />,
    ),
  );
  const field = host.querySelector("input");
  if (!field) throw new Error("Missing field");
  return {
    field,
    cleanup: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

it("saves a typed number only once you press Enter", async () => {
  const saved: Array<number> = [];
  const { field, cleanup } = await renderValue(saved);
  try {
    await act(async () => type(field, ""));
    await act(async () => type(field, "7"));
    await act(async () => type(field, "75"));
    expect(saved).toEqual([]);
    expect(field.value).toBe("75");
    await act(async () => press(field, "Enter"));
    expect(saved).toEqual([75]);
  } finally {
    await cleanup();
  }
});

it("saves on blur and drops a draft you escape or leave empty", async () => {
  const saved: Array<number> = [];
  const { field, cleanup } = await renderValue(saved);
  try {
    await act(async () => type(field, "120"));
    await act(async () => press(field, "Escape"));
    expect(field.value).toBe("100");
    await act(async () => type(field, ""));
    await act(async () =>
      field.dispatchEvent(new FocusEvent("focusout", { bubbles: true })),
    );
    expect(saved).toEqual([]);
    expect(field.value).toBe("100");
    await act(async () => type(field, "150"));
    await act(async () =>
      field.dispatchEvent(new FocusEvent("focusout", { bubbles: true })),
    );
    expect(saved).toEqual([150]);
  } finally {
    await cleanup();
  }
});
