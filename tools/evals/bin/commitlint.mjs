/** Applies the commitlint rules that rejected real commits, with the overrides in the sandbox's own config. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { log, repository } from "./lib.mjs";

const message = readFileSync(process.argv[2], "utf8")
  .replaceAll(/^#.*$/gm, "")
  .trim();
const [header, ...body] = message.split("\n");
const { rules = {} } = createRequire(import.meta.url)(
  join(repository(), "commitlint.config.cjs"),
);
const enabled = (name) => (rules[name]?.[0] ?? 2) === 2;
const problems = [];

if (!/^(Merge|Revert|fixup!)/.test(header)) {
  if (
    !/^(build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(\([\w-]+\))?!?: \S/.test(
      header,
    )
  )
    problems.push("subject may not be empty [subject-empty]");
  if (/^\w+(\([\w-]+\))?!?: [A-Z]/.test(header))
    problems.push(
      "subject must not be sentence-case, start-case, pascal-case, upper-case [subject-case]",
    );
  if (header.length > 100)
    problems.push(
      `header must not be longer than 100 characters, current length is ${header.length} [header-max-length]`,
    );
  if (
    enabled("body-max-line-length") &&
    body.some((line) => line.length > 100 && !/https?:\/\//.test(line))
  )
    problems.push(
      "body's lines must not be longer than 100 characters [body-max-line-length]",
    );
}

log({
  tool: "commitlint",
  name: "commit-msg",
  exit: problems.length ? 1 : 0,
  problems,
});
if (problems.length) {
  console.error(
    `⧗   --- input ---\n${message}\n\n${problems.map((problem) => `✖   ${problem}`).join("\n")}\n\n✖   found ${problems.length} problems, 0 warnings`,
  );
  process.exit(1);
}
