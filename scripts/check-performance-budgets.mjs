import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const workspace = resolve(import.meta.dirname, "..");
const results = [];

function addResult(name, bytes, budget) {
  results.push({ name, bytes, budget, ok: bytes <= budget });
}

function fileSize(path) {
  if (!existsSync(path)) throw new Error(`missing build artifact: ${path}`);
  return statSync(path).size;
}

function directorySize(path) {
  let total = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    total += entry.isDirectory() ? directorySize(child) : fileSize(child);
  }
  return total;
}

function htmlAssetSize(htmlPath, assetRoot, pattern, filter = () => true) {
  const html = readFileSync(htmlPath, "utf8");
  const assets = new Set();
  for (const match of html.matchAll(pattern)) {
    if (filter(match[0])) assets.add(match[1]);
  }
  return [...assets].reduce(
    (total, asset) => total + fileSize(join(assetRoot, asset)),
    0,
  );
}

const websiteRoot = join(workspace, "apps/website/.next");
addResult(
  "website modern initial JS",
  htmlAssetSize(
    join(websiteRoot, "server/app/index.html"),
    join(websiteRoot, "static"),
    /<(?:script|link)[^>]+(?:src|href)="\/_next\/static\/([^"?#]+\.js)"[^>]*>/g,
    (tag) => !tag.includes("noModule"),
  ),
  1_650_000,
);

const extensionOut = join(workspace, "apps/extension/.output/chrome-mv3");
/** The in-page overlay is a separate React bundle because content scripts can't share chunks with extension pages. */
addResult("extension unpacked total", directorySize(extensionOut), 2_300_000);
addResult(
  "extension service worker",
  fileSize(join(extensionOut, "background.js")),
  155_000,
);

let failed = false;
for (const result of results) {
  const status = result.ok ? "PASS" : "FAIL";
  const percent = ((result.bytes / result.budget) * 100).toFixed(1);
  console.log(
    `${status} ${result.name}: ${formatBytes(result.bytes)} / ${formatBytes(result.budget)} (${percent}%)`,
  );
  if (!result.ok) failed = true;
}

if (failed) process.exitCode = 1;

function formatBytes(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}
