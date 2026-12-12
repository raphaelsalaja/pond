import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const FEATURES = fileURLToPath(new URL("../../", import.meta.url));

/** Settings pages, including the ones that live in other features. */
const ROOTS = [
  "settings",
  "rules",
  "share-links",
  "shortcuts",
  "tags/components/manager",
];

const MINOR_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "into",
  "of",
  "on",
  "or",
  "per",
  "the",
  "to",
  "via",
  "with",
]);

function sources(): Array<{ path: string; text: string }> {
  return ROOTS.flatMap((root) => {
    const dir = join(FEATURES, root);
    let entries: Array<string>;
    try {
      entries = readdirSync(dir, { recursive: true, encoding: "utf8" });
    } catch {
      return [];
    }
    return entries
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\./.test(path))
      .map((path) => ({
        path: `${root}/${path}`,
        text: readFileSync(join(dir, path), "utf8"),
      }));
  });
}

function isTitleCase(label: string): boolean {
  const words = label
    .replaceAll(/\$\{[^}]*\}/g, "X")
    .split(/[\s ]+/)
    .slice(1)
    .map((word) => word.replaceAll(/^[("']+|[)"',.:;?!…]+$/g, ""));
  return words.every((word) => !/^[a-z]/.test(word) || MINOR_WORDS.has(word));
}

const TOAST = /notify\(\{([\s\S]*?)\}\)/g;
const TITLE = /title:\s*(?:"([^"]+)"|`([^`]+)`)/g;
const ARIA_LABEL = /aria-label=(?:"([^"]+)"|\{`([^`]+)`\}|\{"([^"]+)"\})/g;

function labels(): Array<string> {
  const found: Array<string> = [];
  for (const { path, text } of sources()) {
    for (const toast of text.matchAll(TOAST)) {
      for (const title of (toast[1] ?? "").matchAll(TITLE)) {
        found.push(`${path}: ${title[1] ?? title[2]}`);
      }
    }
    for (const label of text.matchAll(ARIA_LABEL)) {
      found.push(`${path}: ${label[1] ?? label[2] ?? label[3]}`);
    }
  }
  return found;
}

it("finds the Settings sources it checks", () => {
  expect(labels().length).toBeGreaterThan(50);
});

it("writes Settings toast titles and accessible labels in Title Case", () => {
  const offenders = labels().filter(
    (entry) => !isTitleCase(entry.slice(entry.indexOf(": ") + 2)),
  );
  expect(offenders).toEqual([]);
});
