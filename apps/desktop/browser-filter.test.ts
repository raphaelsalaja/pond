import { join, relative } from "node:path";
import { expect, it } from "vitest";
import { reachesBrowserTests } from "./browser-filter";

const root = import.meta.dirname;
const reaches = (...argv: Array<string>) =>
  reachesBrowserTests(argv, root, "src/**/*.browser.test.{ts,tsx}");

const library = "src/renderer/src/features/library";
const browserTest = `${library}/state/first-page.browser.test.ts`;

it("skips the browser when every path names other tests", () => {
  expect(reaches("run", "start-chunk.test.ts")).toBe(false);
  expect(reaches("run", "src/main/core/rules", "src/main/")).toBe(false);
  expect(reaches("run", "-t", "browser", "src/main/menu.test.ts:12")).toBe(
    false,
  );
});

it("keeps the browser when a path matches one of its tests", () => {
  expect(reaches("run", browserTest)).toBe(true);
  expect(reaches("run", "src/main/menu.test.ts", library)).toBe(true);
  expect(reaches("run", "First-Page")).toBe(true);
  /** Also the end of `src/renderer/src/shared/`. */
  expect(reaches("run", "src/shared/")).toBe(true);
  expect(reaches("run", join(root, browserTest))).toBe(true);
  expect(reaches("run", `./${browserTest}:4`)).toBe(true);
  expect(reaches("run", relative(process.cwd(), join(root, library)))).toBe(
    true,
  );
});

it("keeps the browser when something other than a path picks the tests", () => {
  expect(reaches("run")).toBe(true);
  expect(reaches("run", "-t", "opens a Save")).toBe(true);
  expect(reaches("run", "--project", "node", "start-chunk.test.ts")).toBe(true);
  expect(reaches("run", "--root", "elsewhere", "start-chunk.test.ts")).toBe(
    true,
  );
  expect(reaches("watch", "start-chunk.test.ts")).toBe(true);
  expect(reaches("related", "start-chunk.ts")).toBe(true);
});
