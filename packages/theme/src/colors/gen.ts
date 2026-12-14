import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildColorsCss, buildTokensCss } from "./ramps.ts";
import { buildSwiftTheme } from "./swift.ts";

const here = import.meta.dirname;

const outputs = [
  [join(here, "palette.css"), buildColorsCss()],
  [join(here, "scale.css"), buildTokensCss()],
  [join(here, "../../../../apps/ios/Shared/Theme.swift"), buildSwiftTheme()],
] as const;

if (process.argv.includes("--check")) {
  for (const [path, source] of outputs) {
    if (readFileSync(path, "utf8") !== source) {
      throw new Error(
        "Generated color tokens are stale. Run pnpm --filter @pond/theme generate.",
      );
    }
  }
  console.log(
    "Verified colors/palette.css, colors/scale.css and the iPhone app's Theme.swift",
  );
} else {
  for (const [path, source] of outputs) writeFileSync(path, source);
  console.log(
    "Generated colors/palette.css, colors/scale.css and the iPhone app's Theme.swift",
  );
}
