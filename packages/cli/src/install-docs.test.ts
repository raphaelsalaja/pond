import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Another organization owns the `@pond` npm scope, so `@pond/cli` can't be installed from npm. */
const NPM_INSTALL =
  /\b(?:npm (?:install|i)|npx|pnpm add|yarn (?:global )?add)\b[^\n]*@pond\/cli/;

describe("install docs", () => {
  it.each(["../README.md", "../skill/SKILL.md"])(
    "%s doesn't send people to an npm package that doesn't exist",
    (path) => {
      expect(readFileSync(new URL(path, import.meta.url), "utf8")).not.toMatch(
        NPM_INSTALL,
      );
    },
  );
});
