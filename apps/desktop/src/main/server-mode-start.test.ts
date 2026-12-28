import { expect, it } from "vitest";
import { startScheduledFetching } from "./scheduled-fetching";
import { serverBackgroundDeps } from "./server-mode-start";

it("starts the app's own scheduled fetching for a server", () => {
  expect(serverBackgroundDeps.startScheduledFetching).toBe(
    startScheduledFetching,
  );
});
