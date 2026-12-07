import "@pond/theme/theme.css";
import "../src/reset.css";
import "../src/focus-modality";
import { afterEach, beforeEach } from "vitest";
import { commands } from "vitest/browser";

beforeEach(async () => {
  await commands.parkPointer();
});

afterEach(() => {
  delete document.documentElement.dataset.theme;
});
