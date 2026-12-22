import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

describe("Save to Pond build", () => {
  it("compiles the Finder item resolver into the action", () => {
    const script = readFileSync(
      new URL("../../scripts/build-finder-action.mjs", import.meta.url),
      "utf8",
    );
    expect(script).toMatch(
      /sources:\s*\[[^\]]*ActionRequestHandler\.swift[^\]]*FinderItemResolver\.swift/s,
    );
  });
});

describe.skipIf(process.platform !== "darwin")(
  "Save to Pond item resolution",
  () => {
    let scratch = "";
    let compileStatus: number | null = null;
    let compileError = "";
    let runStatus: number | null = null;
    let output = "";

    beforeAll(() => {
      scratch = realpathSync.native(
        mkdtempSync(join(tmpdir(), "pond-finder-action-")),
      );
      const binary = join(scratch, "resolver-harness");
      const root = fileURLToPath(
        new URL("../../finder-action/", import.meta.url),
      );
      const compile = spawnSync(
        "xcrun",
        [
          "swiftc",
          "-parse-as-library",
          join(root, "ActionRequestHandler.swift"),
          join(root, "FinderItemResolver.swift"),
          join(root, "FinderItemResolverHarness.swift"),
          "-o",
          binary,
        ],
        { encoding: "utf8" },
      );
      compileStatus = compile.status;
      compileError = compile.stderr;
      if (compile.status !== 0) return;

      const run = spawnSync(binary, [scratch], { encoding: "utf8" });
      runStatus = run.status;
      output = `${run.stdout}
${run.stderr}`;
    });

    afterAll(() => {
      rmSync(scratch, { recursive: true, force: true });
    });

    it("compiles the resolver harness", () => {
      expect(compileStatus, compileError).toBe(0);
    });

    it("extracts file and folder URLs from Finder reference representations", () => {
      expect(runStatus, output).toBe(0);
      expect(output).toContain("PASS: public.file-url object");
      expect(output).toContain("PASS: finder.node string reference");
      expect(output).toContain("PASS: finder.node data reference");
      expect(output).toContain("PASS: finder.node folder reference");
      expect(output).toContain("PASS: content type in-place file");
    });

    it("never reads a file's own contents as a reference", () => {
      expect(output).toContain(
        "PASS: text data holding a path is not a reference",
      );
      expect(output).toContain(
        "PASS: copied text file holding a path is not a reference",
      );
    });

    it("reports an error when Finder's items have no attachments", () => {
      expect(output).toContain(
        "PASS: item without attachments reports an error",
      );
    });
  },
);
