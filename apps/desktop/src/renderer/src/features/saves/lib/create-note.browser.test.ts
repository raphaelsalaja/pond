import { expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { createNoteSave } from "./create-note";

it("makes an empty Note the way New Note does", async () => {
  bridge.use({
    query: { "saves.createManual": () => ({ ok: true, id: "note-id" }) },
  });
  await expect(createNoteSave()).resolves.toBe("note-id");
  expect(window.pond.query).toHaveBeenCalledWith("saves.createManual", {
    title: null,
    note: null,
    mediaType: "text",
  });
  expect(window.pond.query).not.toHaveBeenCalledWith(
    "saves.writeNote",
    expect.anything(),
  );
});

it("puts the text in the Note and writes its note.md", async () => {
  bridge.use({
    query: {
      "saves.createManual": () => ({ ok: true, id: "note-id" }),
      "saves.writeNote": () => ({ ok: true, revision: null }),
    },
  });
  await expect(createNoteSave("**Call** the printer")).resolves.toBe("note-id");
  expect(window.pond.query).toHaveBeenCalledWith("saves.createManual", {
    title: null,
    note: "**Call** the printer",
    mediaType: "text",
  });
  expect(window.pond.query).toHaveBeenCalledWith("saves.writeNote", {
    id: "note-id",
    markdown: "**Call** the printer",
  });
});

it("fails when the Library refuses the Note", async () => {
  bridge.use({
    query: {
      "saves.createManual": () => ({ ok: false, error: "empty_input" }),
    },
  });
  await expect(createNoteSave("Text")).rejects.toThrow("Couldn't save");
});
