import { globSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { parseCLI } from "vitest/node";

/** Node uses `\` on Windows, while Vitest compares paths with `/` everywhere. */
function slashed(path: string): string {
  return path.replaceAll("\\", "/");
}

/**
 * Whether `vitest run` with these arguments can reach a browser test. Matches
 * paths the way Vitest does, and answers yes when anything else picks the tests.
 */
export function reachesBrowserTests(
  argv: ReadonlyArray<string>,
  root: string,
  pattern: string,
): boolean {
  if (argv[0] !== "run") return true;
  const { filter, options } = parseCLI(["vitest", ...argv]);
  if (filter.length === 0 || options.project || options.root || options.dir) {
    return true;
  }
  const filters = filter.map((entry) => {
    const path = slashed(entry.replace(/:\d+$/, ""));
    const slash = path.endsWith("/") ? "/" : "";
    return { path, fromRoot: `${slashed(relative(root, path))}${slash}` };
  });
  return globSync(pattern, { cwd: root }).some((file) => {
    const name = slashed(file).toLowerCase();
    return filters.some(
      ({ path, fromRoot }) =>
        (isAbsolute(path) && slashed(join(root, file)).startsWith(path)) ||
        name.includes(path.toLowerCase()) ||
        name.includes(fromRoot.toLowerCase()),
    );
  });
}
