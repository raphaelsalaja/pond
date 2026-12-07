#!/usr/bin/env node
/** Compiles the Quick Look preview extension into `resources/QuickLook`; `sign-mac.cjs` re-signs it for release. */

import { copyFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { buildAppex } from "./lib/build-appex.mjs";

const root = resolve(import.meta.dirname, "..");
const fontSource = resolve(
  root,
  "src/renderer/src/assets/fonts/allo/variable.woff2",
);
const fontTarget = resolve(root, "quick-look/allo-variable.woff2");
if (!existsSync(fontSource)) {
  console.error("[pond quick look] Allo font is missing");
  process.exit(1);
}
copyFileSync(fontSource, fontTarget);

buildAppex({
  tag: "quick look",
  kind: "Quick Look extensions",
  module: "PondQuickLook",
  name: "Pond Quick Look",
  source: "quick-look",
  sources: [
    "HTMLUtilities.swift",
    "ImageResolver.swift",
    "MarkdownRenderer.swift",
    "LibraryPreview.swift",
    "PreviewRenderer.swift",
    "PreviewViewController.swift",
  ],
  entitlements: "quick-look.entitlements",
  bundleSuffix: "QuickLook",
  output: "resources/QuickLook",
  frameworks: ["QuickLookUI", "WebKit", "UniformTypeIdentifiers"],
  resources: ["preview.css", "allo-variable.woff2"],
});
