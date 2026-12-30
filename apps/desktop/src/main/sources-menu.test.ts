import type { Source } from "@pond/schema";
import { expect, it } from "vitest";
import { fetchFromMenu } from "./sources-menu";

it("fetches from the menu in the Library shown, since a menu click starts in none", async () => {
  let inside = false;
  const ran: Array<[Source | "all", boolean]> = [];
  const deps = {
    inLibrary: async (run: () => Promise<void>) => {
      inside = true;
      try {
        await run();
      } finally {
        inside = false;
      }
    },
    loadSync: async () => ({
      syncAllSources: async () => {
        ran.push(["all", inside]);
      },
      syncSource: async (source: Source) => {
        ran.push([source, inside]);
      },
    }),
  };

  await fetchFromMenu(null, deps);
  await fetchFromMenu("twitter", deps);

  expect(ran).toEqual([
    ["all", true],
    ["twitter", true],
  ]);
});
