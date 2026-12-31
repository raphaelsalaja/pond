import { afterEach, expect, it, vi } from "vitest";
import { toastManager } from "@/shared/lib/toast";
import { bridge } from "@/shared/test/pond-bridge";
import { switchLibrary } from "./library-location";

afterEach(() => {
  vi.restoreAllMocks();
});

it("shows a refusal from the main process in its own words", async () => {
  const add = vi.spyOn(toastManager, "add");
  bridge.use({
    query: {
      "library.switchTo": () => {
        throw new Error(
          "Error invoking remote method 'pond:query': PondUserError: This Library is still finishing an import. Try again when it is done.",
        );
      },
    },
  });

  await switchLibrary("/Users/rafa/Work.pond");

  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "Couldn't open library",
      description:
        "This Library is still finishing an import. Try again when it is done.",
    }),
  );
});

it("keeps the words of a failure that is not a refusal", async () => {
  const add = vi.spyOn(toastManager, "add");
  bridge.use({
    query: {
      "library.switchTo": () => {
        throw new Error("The disk is full.");
      },
    },
  });

  await switchLibrary("/Users/rafa/Work.pond");

  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({ description: "The disk is full." }),
  );
});
