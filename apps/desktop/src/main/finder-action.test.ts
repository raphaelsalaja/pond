import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const entitlements = readFileSync(
  new URL("../../finder-action/action.entitlements", import.meta.url),
  "utf8",
);

/** The `<string>` paths listed under one entitlement key, or null when the key is missing. */
function pathsFor(key: string): Array<string> | null {
  const start = entitlements.indexOf(`<key>${key}</key>`);
  if (start === -1) return null;
  const array = entitlements.slice(start).match(/<array>([\s\S]*?)<\/array>/);
  return [...(array?.[1] ?? "").matchAll(/<string>([^<]*)<\/string>/g)].map(
    (match) => match[1] ?? "",
  );
}

describe("Save to Pond entitlements", () => {
  it("can read any file Finder selects, so Launch Services hands it to Pond", () => {
    expect(entitlements).toMatch(
      /<key>com\.apple\.security\.app-sandbox<\/key>\s*<true\/>/,
    );
    expect(
      pathsFor(
        "com.apple.security.temporary-exception.files.absolute-path.read-only",
      ),
    ).toEqual(["/"]);
  });

  it("never gets write access", () => {
    expect(entitlements).not.toMatch(/read-write/);
  });
});
