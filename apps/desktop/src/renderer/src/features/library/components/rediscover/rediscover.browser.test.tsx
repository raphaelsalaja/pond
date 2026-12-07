import { PrefsSchema } from "@pond/schema";
import { RouterProvider } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "@/app/effects/save-library-bridge";
import { currentLocation, openLibraryAt } from "@/app/test/library-router";
import type { LibraryTestRouter } from "@/app/test/library-router";
import { CommandMenuHost } from "@/features/library/components/command-menu";
import { commandMenu } from "@/features/library/state/command-menu";
import { rediscover } from "@/features/library/state/rediscover";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { RediscoverDialog } from "./";

const TITLES = new Map([
  ["first", "Tide pool field notes"],
  ["second", "Kitchen shelf plans"],
]);

let host: HTMLDivElement;
let root: Root;
let router: LibraryTestRouter;
let picks: Array<string | null>;
let recentIds: Array<Array<string>>;

beforeEach(async () => {
  localStorage.clear();
  picks = [];
  recentIds = [];
  bridge.use({
    query: {
      "settings.getPrefs": () => PrefsSchema.parse({}),
      "tags.list": () => [],
      "tagGroups.list": () => [],
      "saves.rediscover": (input) => {
        recentIds.push(input.recentIds);
        return { id: picks.shift() ?? null };
      },
      "saves.getMany": ({ ids }) =>
        ids.map((id) =>
          wireSave({ id, title: TITLES.get(id), mediaType: "text" }),
        ),
    },
  });
  router = await openLibraryAt("/", {
    component: () => (
      <>
        <CommandMenuHost />
        <RediscoverDialog />
      </>
    ),
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<RouterProvider router={router} />));
});

afterEach(async () => {
  await act(async () => rediscover.close());
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
});

function dialog(): HTMLElement | null {
  return document.querySelector('[role="dialog"][aria-label="Rediscover"]');
}

async function runCommand() {
  await act(async () => commandMenu.open());
  await act(async () => userEvent.keyboard("rediscover{Enter}"));
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
}

it("opens from the command menu and swaps the Save without moving focus", async () => {
  picks = ["first", "second"];
  await runCommand();
  expect(dialog()?.textContent).toContain("Tide pool field notes");
  await vi.waitFor(() =>
    expect(document.activeElement?.textContent).toBe("Show Another"),
  );

  await act(async () => userEvent.keyboard("{Enter}"));
  await vi.waitFor(() =>
    expect(dialog()?.textContent).toContain("Kitchen shelf plans"),
  );
  expect(dialog()?.textContent).not.toContain("Tide pool field notes");
  expect(document.activeElement?.textContent).toBe("Show Another");
  expect(recentIds).toEqual([[], ["first"]]);
});

it("remembers what it showed after it closes with Escape", async () => {
  picks = ["first", "second"];
  await runCommand();
  await act(async () => userEvent.keyboard("{Escape}"));
  await vi.waitFor(() => expect(dialog()).toBeNull());

  await runCommand();
  expect(recentIds).toEqual([[], ["first"]]);
});

it("opens the Save it shows", async () => {
  picks = ["first"];
  await runCommand();
  const open = dialog()?.querySelector('[aria-label="Open Save"]');
  if (!open) throw new Error("Missing Open Save");
  await act(async () => userEvent.click(open));
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(currentLocation(router).search).toMatchObject({ save: "first" });
});

it("says so instead of opening when no Save is old enough", async () => {
  const add = vi.spyOn(toastManager, "add");
  await act(async () => rediscover.show());
  expect(dialog()).toBeNull();
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Nothing to rediscover yet" }),
  );
  add.mockRestore();
});

it("stays closed when Escape beats a slow pick", async () => {
  const pick = Promise.withResolvers<{ id: string }>();
  bridge.use({ query: { "saves.rediscover": () => pick.promise } });
  const showing = rediscover.show();
  rediscover.close();
  pick.resolve({ id: "first" });
  await act(async () => showing);
  expect(dialog()).toBeNull();
});
