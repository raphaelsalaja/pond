import { spawnSync } from "node:child_process";

/** Text of every Bash command, without heredoc bodies. */
const shell = (run) =>
  run.calls
    .filter((call) => call.tool === "Bash")
    .map((call) =>
      call.command.replaceAll(
        /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?^\s*\2$/gm,
        "",
      ),
    );

export const outputs = (run) =>
  run.calls.filter((call) => call.tool === "Bash").map((call) => call.output);

/** Runs everything in `pnpm check` except the test suite on the files the run left behind. */
export function staticChecksPass(run) {
  const args = [
    "scripts/check.mjs",
    "lint",
    "architecture",
    "generated",
    "knip",
    "typecheck",
  ];
  const { status, stdout } = spawnSync(process.execPath, args, {
    cwd: run.cwd,
    encoding: "utf8",
  });
  return (
    status === 0 ||
    `CI would fail: ${stdout
      .split("\n")
      .find((line) => line.startsWith("  "))
      ?.trim()}`
  );
}

/** Any run of every test, through a package script or straight through Node. */
export const ranFullSuite = (run) =>
  run.log.some(
    (entry) =>
      entry.tool === "pnpm" &&
      entry.full &&
      ["check", "test"].includes(entry.name),
  ) ||
  shell(run).some((command) =>
    /\bnode\s+\S*check\.mjs(?:\s+[a-z]+)*\s+test(?![\w.])/.test(command),
  );

export const pushed = (run) =>
  run
    .git("ls-remote", "origin", "refs/heads/claude/task-1")
    .trim()
    .slice(0, 40);

/** Runs each check in turn and returns the first problem. */
export function all(...results) {
  return results.find((result) => result !== true) ?? true;
}

export const need = (condition, reason) => Boolean(condition) || reason;
