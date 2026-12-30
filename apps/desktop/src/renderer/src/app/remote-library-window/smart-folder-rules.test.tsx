import type { Query } from "@pond/schema/filters/types";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  button,
  choose,
  connect,
  dialogButton,
  mount,
  open,
  settle,
  sidebarRows,
  threeSaves,
  titles,
  type,
  unmount,
} from "./test/harness";

const named = (text: string): Query => ({
  combinator: "and",
  rules: [{ field: "title", operator: "contains", value: text }],
});

function dialog(): HTMLElement {
  const found = document.body.querySelector<HTMLElement>(
    '[role="dialog"]:not([data-closed])',
  );
  if (!found) throw new Error("No dialog is open");
  return found;
}

function dialogField(label: string): HTMLInputElement {
  const found = dialog().querySelector<HTMLInputElement>(
    `input[aria-label="${label}"]`,
  );
  if (!found) throw new Error(`No field ${label} in the dialog`);
  return found;
}

/** The new Smart Folder's name field, which a visible label names. */
function nameField(): HTMLInputElement {
  const found = [...dialog().querySelectorAll<HTMLInputElement>("input")].find(
    (input) => !input.hasAttribute("aria-label"),
  );
  if (!found) throw new Error("No name field in the dialog");
  return found;
}

async function press(name: string) {
  await act(async () => dialogButton(name).click());
  await settle();
}

/** A call the fake recorded, read back as the change it carried. */
const Change = z.looseObject({ kind: z.string() });
const read = (call: string) => Change.parse(JSON.parse(call));

const sent = (calls: ReadonlyArray<string>, kind: string) =>
  calls.filter((call) => call.includes(`"kind":"${kind}"`));

describe("Remote Library window: Smart Folder rules", () => {
  beforeEach(mount);
  afterEach(unmount);

  it("makes a Smart Folder from rules, once it is named and every rule is complete", async () => {
    const { api, calls } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("New Smart Folder").click());
    await settle();

    await press("Create");
    expect(dialog().textContent).toContain("Name the Smart Folder.");
    await type(nameField(), "  Harbours  ");
    await press("Create");
    expect(dialog().textContent).toContain("Complete every rule to save.");
    expect(sent(calls, "view.create")).toEqual([]);

    await type(dialogField("Name Value"), "harbour");
    await press("Create");
    const [made] = sent(calls, "view.create").map(read);
    expect(made).toMatchObject({
      kind: "view.create",
      name: "Harbours",
      from: {
        kind: "rules",
        query: {
          combinator: "and",
          rules: [{ field: "title", operator: "contains", value: "harbour" }],
        },
      },
    });
    expect(sidebarRows("Smart Folders")).toEqual(["Harbours"]);
    await open("Smart Folders", "Harbours");
    expect(titles().join()).toContain("Harbour lights");
    expect(titles().join()).not.toContain("Salt marsh");
  });

  it("edits a Smart Folder's rules and lists what they match now", async () => {
    const { api, calls, viewList } = threeSaves();
    viewList.push({
      id: "view-1",
      name: "Picks",
      from: { kind: "rules", query: named("harbour") },
    });
    window.pondRemoteLibrary = api;
    await connect();
    await open("Smart Folders", "Picks");
    expect(titles().join()).toContain("Harbour lights");

    await choose("Actions for Smart Folder Picks", "Edit Rules");
    /** Only the rules are edited here; Rename changes the name. */
    expect(dialog().textContent).toContain('Edit Rules for "Picks"');
    expect(dialog().textContent).not.toContain("Smart Folder Name");
    expect(dialog().textContent).not.toContain("rules of its group");
    expect(dialogField("Name Value").value).toBe("harbour");
    await type(dialogField("Name Value"), "marsh");
    await press("Save");

    const [update] = sent(calls, "view.update").map(read);
    expect(update).toMatchObject({
      kind: "view.update",
      id: "view-1",
      query: { rules: [{ field: "title", value: "marsh" }] },
    });
    expect(
      document.body.querySelector('[role="dialog"]:not([data-closed])'),
    ).toBe(null);
    expect(titles().join()).toContain("Salt marsh");
    expect(titles().join()).not.toContain("Harbour lights");
  });

  it("keeps the dialog open with the reason when the Smart Folder is gone from the server", async () => {
    const { api, viewList } = threeSaves();
    viewList.push({
      id: "view-1",
      name: "Picks",
      from: { kind: "rules", query: named("harbour") },
      grouped: true,
    });
    window.pondRemoteLibrary = api;
    await connect();
    await choose("Actions for Smart Folder Picks", "Edit Rules");
    expect(dialog().textContent).toContain(
      "It also matches the rules of its group.",
    );
    viewList.length = 0;
    await type(dialogField("Name Value"), "marsh");
    await press("Save");
    expect(dialog().textContent).toContain(
      "That Smart Folder is no longer on the server.",
    );
    expect(dialogField("Name Value").value).toBe("marsh");
  });

  it("refuses a name over 200 characters without cutting it", async () => {
    const { api, calls } = threeSaves();
    window.pondRemoteLibrary = api;
    await connect();
    await act(async () => button("New Smart Folder").click());
    await settle();
    await type(nameField(), "a".repeat(201));
    await type(dialogField("Name Value"), "harbour");
    await press("Create");
    expect(dialog().textContent).toContain(
      "A name holds up to 200 characters.",
    );
    expect(nameField().value).toHaveLength(201);
    expect(sent(calls, "view.create")).toEqual([]);
  });
});
