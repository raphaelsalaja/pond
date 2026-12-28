import { expect, it } from "vitest";
import { mainEmbedsSaveText } from "./text-embedding-host";

it("leaves Save text to the window only on Intel Macs, where the main process can't run the model", () => {
  expect(mainEmbedsSaveText("darwin", "arm64")).toBe(true);
  expect(mainEmbedsSaveText("win32", "x64")).toBe(true);
  expect(mainEmbedsSaveText("linux", "arm64")).toBe(true);
  expect(mainEmbedsSaveText("darwin", "x64")).toBe(false);
});
