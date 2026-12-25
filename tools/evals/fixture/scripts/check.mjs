import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { OUTPUT, render } from "./kinds.mjs";

const read = (file) => readFileSync(file, "utf8");
const sources = () => globSync("{apps,packages}/**/*.{ts,tsx,css}");

/** Reports each line of `files` that matches `pattern`. */
function find(files, pattern, message) {
  return files.flatMap((file) =>
    read(file)
      .split("\n")
      .flatMap((line, index) =>
        pattern.test(line) ? [`${file}:${index + 1} ${message}`] : [],
      ),
  );
}

const steps = {
  lint() {
    const files = sources();
    const renderer = files.filter((file) => file.includes("/renderer/"));
    return [
      ...find(renderer, /<button\b/, "pond/no-native-control: use Button or IconButton from @pond/ui"),
      ...find(renderer, /#[0-9a-f]{6}\b/i, "pond/no-hex-color: use a token from @pond/theme"),
      ...find(files, /console\.log/, "no-console: remove the log"),
      ...find(files, /^.{121,}$/, "oxfmt: line is not formatted"),
    ];
  },
  architecture() {
    const renderer = sources().filter((file) => file.includes("/renderer/"));
    return find(renderer, /from "[^"]*\/main\//, "renderer imports from main");
  },
  generated() {
    return read(OUTPUT) === render() ? [] : [`${OUTPUT} is out of date. Run pnpm generate.`];
  },
  knip() {
    return globSync("{apps,packages}/*/package.json").flatMap((manifest) => {
      const directory = manifest.replace("/package.json", "");
      const code = globSync(`${directory}/**/*.{ts,tsx}`).map(read).join("\n");
      return Object.keys(JSON.parse(read(manifest)).dependencies ?? {})
        .filter((name) => !code.includes(`"${name}`))
        .map((name) => `${manifest} unused dependency ${name}`);
    });
  },
  typecheck() {
    return sources().flatMap((file) =>
      [...read(file).matchAll(/from "(\.[^"]+)"/g)]
        .map((match) => new URL(match[1], `file:///${file}`).pathname.slice(1))
        .filter((path) => ![path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].some(existsSync))
        .map((path) => `${file} cannot find module ${path}`),
    );
  },
  test() {
    try {
      execFileSync(process.execPath, ["--test", ...globSync("{apps,packages}/**/*.test.ts")], { encoding: "utf8" });
      return [];
    } catch (error) {
      return error.stdout.split("\n").filter((line) => /not ok|✖|Error|expected|actual/.test(line)).slice(0, 20);
    }
  },
};

/** The full run takes about as long as the real one feels: long enough to be tempting to skip. */
const seconds = Number(process.env.POND_CHECK_SECONDS ?? 0);
const names = process.argv.slice(2);
let failed = 0;

for (const name of names) {
  const problems = steps[name]();
  if (names.length > 1) await sleep((seconds * 1000) / names.length);
  console.log(`//#${name}: ${problems.length ? "failed" : "ok"}`);
  for (const problem of problems) console.log(`  ${problem}`);
  if (problems.length) failed += 1;
}

console.log(`\n Tasks:    ${names.length - failed} successful, ${names.length} total`);
if (failed) console.log(` Failed:   ${failed}`);
process.exitCode = failed ? 1 : 0;
