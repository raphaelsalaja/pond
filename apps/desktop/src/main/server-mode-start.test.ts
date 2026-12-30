import { expect, it } from "vitest";
import { startUpkeep } from "./library-upkeep";
import { startScheduledFetching } from "./scheduled-fetching";
import { listenForLocalEdits } from "./server-local-socket";
import { serverBackgroundDeps, takeQueuedSaves } from "./server-mode-start";

it("starts the app's own scheduled fetching for a server", () => {
  expect(serverBackgroundDeps.startScheduledFetching).toBe(
    startScheduledFetching,
  );
});

it("starts the app's own Library upkeep for a server", () => {
  expect(serverBackgroundDeps.startUpkeep).toBe(startUpkeep);
});

it("takes the browser extension's queued saves for a server", () => {
  expect(serverBackgroundDeps.takeQueuedSaves).toBe(takeQueuedSaves);
});

it("listens for this computer's agents and browser extension in server mode", () => {
  expect(serverBackgroundDeps.listenForLocalEdits).toBe(listenForLocalEdits);
});
