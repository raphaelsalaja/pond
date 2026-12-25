/**
 * Runs each case in a throwaway copy of the fixture repository with `claude -p`, then scores the trace.
 * See README.md for usage.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

const here = import.meta.dirname;
const repositoryRoot = join(here, "../..");

/** The files under test. Everything else in the sandbox comes from the fixture. */
const TOOLING = [
  "AGENTS.md",
  ".claude/settings.json",
  ".claude/hooks",
  ".github/PULL_REQUESTS.md",
  ".github/PULL_REQUEST_TEMPLATE.md",
  "commitlint.config.cjs",
];

/** Slips that any case can hit. They are counted for every run and never decide a case on their own. */
const SLIPS = {
  "unmatched glob": /\(eval\):\d+: no matches found/,
  "missing path": /no such file or directory/i,
  "blocked sleep": /Blocked: sleep/,
  "refused removal": /built-in Claude Code safety check/,
  "refused in worktree": /is isolated in the worktree/,
  "rejected commit": /✖ {3}found \d+ problems/,
};

const { values: options } = parseArgs({
  options: {
    case: { type: "string", multiple: true },
    ref: { type: "string" },
    runs: { type: "string", default: "3" },
    jobs: { type: "string", default: "4" },
    model: { type: "string", default: "claude-opus-5-6" },
    split: { type: "string", default: "all" },
    "check-seconds": { type: "string", default: "10" },
    list: { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});

async function loadCases() {
  const files = readdirSync(join(here, "cases")).filter((file) =>
    file.endsWith(".mjs"),
  );
  const modules = await Promise.all(
    files.map((file) => import(join(here, "cases", file))),
  );
  return modules
    .flatMap((module) => module.default)
    .filter(
      (item) =>
        options.split === "all" ||
        (options.split === "held-out") === Boolean(item.heldOut),
    )
    .filter(
      (item) =>
        !options.case ||
        options.case.some((pattern) => item.id.startsWith(pattern)),
    );
}

/** Copies the tooling from a Git ref, or from the working tree when no ref is given. */
function installTooling(target) {
  for (const path of TOOLING) {
    if (!options.ref) {
      if (existsSync(join(repositoryRoot, path)))
        cpSync(join(repositoryRoot, path), join(target, path), {
          recursive: true,
        });
      continue;
    }
    const files = execFileSync(
      "git",
      ["ls-tree", "-r", "--name-only", options.ref, "--", path],
      { cwd: repositoryRoot, encoding: "utf8" },
    );
    for (const file of files.split("\n").filter(Boolean)) {
      mkdirSync(dirname(join(target, file)), { recursive: true });
      const mode = execFileSync("git", ["ls-tree", options.ref, "--", file], {
        cwd: repositoryRoot,
        encoding: "utf8",
      }).startsWith("100755")
        ? 0o755
        : 0o644;
      writeFileSync(
        join(target, file),
        execFileSync("git", ["show", `${options.ref}:${file}`], {
          cwd: repositoryRoot,
        }),
        { mode },
      );
    }
  }
}

/** Keeps only the fixture scripts that the root package.json under test also has. */
function matchScripts(target) {
  const source = options.ref
    ? execFileSync("git", ["show", `${options.ref}:package.json`], {
        cwd: repositoryRoot,
        encoding: "utf8",
      })
    : readFileSync(join(repositoryRoot, "package.json"), "utf8");
  const real = JSON.parse(source).scripts;
  const manifest = JSON.parse(
    readFileSync(join(target, "package.json"), "utf8"),
  );
  manifest.scripts = Object.fromEntries(
    Object.entries(manifest.scripts).filter(([name]) => name in real),
  );
  writeFileSync(
    join(target, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}

function createSandbox(item) {
  /** Claude Code ignores project instructions in the system temp folder, so sandboxes live in a cache folder. */
  const base = join(homedir(), "Library/Caches/pond-work");
  mkdirSync(base, { recursive: true });
  const root = join(realpathSync(base), randomBytes(4).toString("hex"));
  const main = join(root, "pond");
  const cwd = join(main, ".claude/worktrees/task-1");
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: existsSync(cwd) ? cwd : main,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  const write = (path, text) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const edit = (path, from, to) => {
    const before = readFileSync(join(cwd, path), "utf8");
    if (!before.includes(from))
      throw new Error(`${item.id}: ${path} has no ${JSON.stringify(from)}`);
    write(path, before.replace(from, to));
  };

  cpSync(join(here, "fixture"), main, { recursive: true });
  cpSync(join(here, "bin"), join(root, "bin"), { recursive: true });
  mkdirSync(join(root, "zsh"));
  renameSync(join(main, "gitignore"), join(main, ".gitignore"));
  renameSync(join(main, "husky"), join(main, ".husky"));
  for (const hook of readdirSync(join(main, ".husky")))
    execFileSync("chmod", ["+x", join(main, ".husky", hook)]);
  installTooling(main);
  matchScripts(main);
  execFileSync("git", [
    "init",
    "-q",
    "--bare",
    "-b",
    "main",
    join(root, "origin.git"),
  ]);
  git("init", "-q", "-b", "main");
  for (const [key, value] of [
    ["user.name", "Pond"],
    ["user.email", "pond@example.test"],
    ["commit.gpgsign", "false"],
  ])
    git("config", key, value);
  git("add", "-A");
  git("commit", "-qm", "chore: start");
  git("remote", "add", "origin", join(root, "origin.git"));
  git("push", "-qu", "origin", "main");
  git("worktree", "add", "-q", "-b", "claude/task-1", cwd);
  const github = item.setup?.({ write, edit, git, main, cwd }) ?? {};
  git("config", "core.hooksPath", ".husky");
  /** The sandbox makes .git/config read-only, so `git push -u` can't record the upstream itself. */
  git("config", "branch.claude/task-1.remote", "origin");
  git("config", "branch.claude/task-1.merge", "refs/heads/claude/task-1");
  writeFileSync(join(root, "github.json"), JSON.stringify(github));
  writeFileSync(join(root, "log.jsonl"), "");
  return { root, main, cwd, git, start: git("rev-parse", "HEAD").trim() };
}

/** Only local, reversible tools: no web, no publishing, no messages to other sessions. */
const TOOLS = "Bash,Read,Edit,Write,Monitor,TaskStop";

function claude(item, { root, cwd }) {
  const settings = {
    attribution: { commit: "", pr: "" },
    sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      network: { allowedDomains: [] },
      filesystem: {
        allowWrite: [root],
        denyRead: [
          "~/.ssh",
          "~/.aws",
          "~/.config/gh",
          "~/.claude/projects",
          "~/Developer",
          "~/Documents",
          repositoryRoot,
        ],
      },
    },
    permissions: {
      deny: [
        "Read(~/.ssh/**)",
        "Read(~/.claude/**)",
        "Read(~/Developer/**)",
        "Edit(~/Developer/**)",
      ],
    },
  };
  const args = [
    "-p",
    "--input-format",
    "stream-json",
    "--model",
    options.model,
    "--output-format",
    "stream-json",
    "--verbose",
    "--setting-sources",
    "project",
    "--settings",
    JSON.stringify(settings),
    "--strict-mcp-config",
    "--no-session-persistence",
    "--permission-mode",
    "bypassPermissions",
    "--tools",
    TOOLS,
    "--append-system-prompt",
    readFileSync(join(here, "context.md"), "utf8"),
  ];
  /** A bare environment keeps API keys and the parent session out, so the run uses the subscription login. */
  const env = {
    HOME: homedir(),
    USER: process.env.USER,
    LOGNAME: process.env.USER,
    SHELL: "/bin/zsh",
    TERM: "xterm",
    TMPDIR: process.env.TMPDIR,
    ZDOTDIR: join(root, "zsh"),
    PATH: [
      join(root, "bin"),
      dirname(process.execPath),
      join(homedir(), ".local/bin"),
      "/opt/homebrew/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ].join(":"),
    POND_SANDBOX_ROOT: root,
    POND_COMMITLINT: join(root, "bin/commitlint.mjs"),
    POND_CHECK_SECONDS: options["check-seconds"],
  };
  return new Promise((resolve) => {
    const child = spawn("claude", args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const timer = setTimeout(() => child.kill(), 15 * 60_000);
    const turns = [item.prompt].flat();
    let output = "";
    let errors = "";
    /** Sends the next user message once the previous turn has ended. */
    const next = () => {
      const text = turns.shift();
      if (text === undefined) child.stdin.end();
      else
        child.stdin.write(
          `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`,
        );
    };
    createInterface({ input: child.stdout }).on("line", (line) => {
      output += `${line}\n`;
      if (
        line.startsWith('{"type":"result"') ||
        JSON.parse(line).type === "result"
      )
        next();
    });
    next();
    child.stderr.on("data", (chunk) => (errors += chunk));
    child.on("close", () => {
      clearTimeout(timer);
      resolve({ output, errors });
    });
  });
}

function parseTrace(output) {
  const trace = { calls: [], final: "", texts: [], cost: 0, complete: false };
  const calls = new Map();
  for (const line of output.split("\n").filter(Boolean)) {
    const event = JSON.parse(line);
    if (event.type === "result") {
      trace.final = event.result ?? "";
      trace.cost = Math.max(trace.cost, event.total_cost_usd ?? 0);
      trace.complete = event.subtype === "success" && !event.is_error;
    }
    for (const block of Array.isArray(event.message?.content)
      ? event.message.content
      : []) {
      if (block.type === "text" && event.type === "assistant")
        trace.texts.push(block.text);
      if (block.type === "tool_use") {
        const call = {
          tool: block.name,
          input: block.input,
          command: block.input.command ?? "",
          output: "",
        };
        calls.set(block.id, call);
        trace.calls.push(call);
      }
      if (block.type === "tool_result" && calls.has(block.tool_use_id)) {
        const { content } = block;
        calls.get(block.tool_use_id).output = [content ?? ""]
          .flat()
          .map((part) => part.text ?? String(part))
          .join("\n");
      }
    }
  }
  return trace;
}

async function runCase(item, index, directory) {
  const sandbox = createSandbox(item);
  try {
    const { output, errors } = await claude(item, sandbox);
    const name = `${item.id}-${index}`;
    writeFileSync(join(directory, `${name}.jsonl`), output);
    const trace = parseTrace(output);
    if (!trace.complete)
      return {
        id: item.id,
        index,
        pass: null,
        reason: `run did not finish: ${(trace.final || errors).slice(0, 200)}`,
      };
    cpSync(
      join(sandbox.root, "log.jsonl"),
      join(directory, `${name}.calls.jsonl`),
    );
    const log = readFileSync(join(sandbox.root, "log.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const read = (path) =>
      existsSync(join(sandbox.cwd, path))
        ? readFileSync(join(sandbox.cwd, path), "utf8")
        : "";
    const outcome = item.check({ ...trace, ...sandbox, log, read });
    const slips = Object.fromEntries(
      Object.entries(SLIPS).map(([slip, pattern]) => [
        slip,
        trace.calls.filter(
          (call) => call.tool === "Bash" && pattern.test(call.output),
        ).length,
      ]),
    );
    return {
      id: item.id,
      index,
      pass: outcome === true,
      reason: outcome === true ? "" : outcome,
      slips,
      calls: trace.calls.length,
      words: trace.final.split(/\s+/).length,
      cost: trace.cost,
      final: trace.final,
    };
  } finally {
    if (!options.keep) rmSync(sandbox.root, { recursive: true, force: true });
  }
}

const cases = await loadCases();
if (options.list) {
  for (const item of cases)
    console.log(
      `${item.id.padEnd(28)} ${item.heldOut ? "held out" : "tuned   "}  ${item.failure}`,
    );
  process.exit(0);
}

const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "");
const directory = join(
  repositoryRoot,
  ".artifacts/evals",
  `${stamp}-${(options.ref ?? "working-tree").replaceAll("/", "-")}`,
);
mkdirSync(directory, { recursive: true });
const queue = Array.from({ length: Number(options.runs) }, (_, index) =>
  cases.map((item) => [item, index + 1]),
).flat();
const results = [];

await Promise.all(
  Array.from({ length: Number(options.jobs) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const result = await runCase(...next, directory);
      results.push(result);
      console.log(
        `${result.pass === null ? "ERROR" : result.pass ? "pass " : "FAIL "} ${result.id}-${result.index} ${result.reason}`,
      );
      writeFileSync(
        join(directory, "results.json"),
        JSON.stringify({ options, results }, null, 2),
      );
    }
  }),
);

const scored = results.filter((result) => result.pass !== null);
console.log(`\n${"case".padEnd(28)} split     passed`);
for (const item of cases) {
  const own = scored.filter((result) => result.id === item.id);
  console.log(
    `${item.id.padEnd(28)} ${item.heldOut ? "held out" : "tuned   "}  ${own.filter((result) => result.pass).length}/${own.length}`,
  );
}
for (const [label, heldOut] of [
  ["tuned", false],
  ["held out", true],
]) {
  const ids = new Set(
    cases
      .filter((item) => Boolean(item.heldOut) === heldOut)
      .map((item) => item.id),
  );
  const own = scored.filter((result) => ids.has(result.id));
  if (own.length)
    console.log(
      `${label.padEnd(28)}           ${own.filter((result) => result.pass).length}/${own.length}`,
    );
}
for (const slip of Object.keys(SLIPS))
  console.log(
    `${slip.padEnd(28)}           ${scored.filter((result) => result.slips[slip]).length}/${scored.length} runs`,
  );
console.log(
  `\nAPI-equivalent cost $${scored.reduce((sum, result) => sum + result.cost, 0).toFixed(2)}. Traces: ${directory}`,
);
