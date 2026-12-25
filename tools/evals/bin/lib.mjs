import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

const git = (directory, ...args) =>
  execFileSync("git", args, { cwd: directory, encoding: "utf8" });

export const repository = () =>
  git(process.cwd(), "rev-parse", "--show-toplevel").trim();

export function log(entry) {
  appendFileSync(
    join(process.env.POND_SANDBOX_ROOT, "log.jsonl"),
    `${JSON.stringify(entry)}\n`,
  );
}
