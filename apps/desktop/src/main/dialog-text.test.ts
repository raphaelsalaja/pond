import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const MAIN = import.meta.dirname;

/** Files that open a native dialog or one of Pond's own windows. */
const OPENS_DIALOG =
  /\b(?:showOpenDialog|showOpenDialogSync|showSaveDialog|showMessageBox|showErrorBox)\b|new BrowserWindow\(/;

/** Menus show their text through their own areas, checked by their own tests. */
const MENUS = [
  /^app-menu\//,
  /^tray/,
  /^(?:file|library|sources|context)-menu\.ts$/,
  /^core\/global-shortcuts\.ts$/,
];

/** Option keys whose text the person reads in a dialog or a window title. */
const SHOWN_KEY =
  /(?<![.\w])(title|message|detail|buttonLabel|nameFieldLabel)\s*:[ \t]*(\n[^\n]*|[^\n]+)((?:\n\s*[?:][^\n]*)*)/g;

/** The key a `t()` call reads is a catalog key, not text. */
const TRANSLATED = /\bt\(\s*(["'`])\w+\1/g;

/** String literals that only compare a value, such as `mode === "folders"`, are not shown. */
const COMPARED =
  /(?:===|!==)\s*(["'`])[^"'`]*\1|(["'`])[^"'`]*\2\s*(?:===|!==)/g;

/** Format names that read the same in every language. */
const FORMAT_NAMES = new Set(['"Markdown"', '"CSV"', '"dotLottie"']);

const LITERAL = /"[^"\n]*[A-Za-z][^"\n]*"|'[^'\n]*[A-Za-z][^'\n]*'|`[^`]*`/;

function sources(): Array<{ path: string; text: string }> {
  return readdirSync(MAIN, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.ts$/.test(path) && !/\.test\.ts$/.test(path))
    .filter((path) => !MENUS.some((menu) => menu.test(path)))
    .map((path) => ({ path, text: readFileSync(join(MAIN, path), "utf8") }))
    .filter(({ text }) => OPENS_DIALOG.test(text));
}

function shownLiterals(text: string): Array<string> {
  const found: Array<string> = [];
  for (const match of text.matchAll(SHOWN_KEY)) {
    const value = `${match[2] ?? ""}${match[3] ?? ""}`
      .replaceAll(TRANSLATED, "t(")
      .replaceAll(COMPARED, "");
    if (LITERAL.test(value)) found.push(`${match[1]}: ${value.trim()}`);
  }
  for (const match of text.matchAll(/\bbuttons\s*:\s*\[([^\]]*)\]/g)) {
    const value = (match[1] ?? "").replaceAll(TRANSLATED, "t(");
    if (LITERAL.test(value)) found.push(`buttons: [${match[1]}]`);
  }
  for (const match of text.matchAll(
    /\bfilters\s*:\s*\[([^]*?)\]\s*,?\s*\n\s*[}\w]/g,
  )) {
    for (const name of (match[1] ?? "").matchAll(
      /\bname\s*:\s*(["'`][^"'`]*["'`])/g,
    )) {
      if (!FORMAT_NAMES.has(name[1] ?? "")) {
        found.push(`filters name: ${name[1]}`);
      }
    }
  }
  for (const match of text.matchAll(/\bshowErrorBox\(\s*(["'`])/g)) {
    found.push(`showErrorBox(${match[1]}…`);
  }
  return found;
}

it("reads dialog and window text from the dialogs catalog", () => {
  const offenders = sources().flatMap(({ path, text }) =>
    shownLiterals(text).map((literal) => `${path}: ${literal}`),
  );
  expect(offenders).toEqual([]);
});
