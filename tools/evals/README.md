# Agent evals

These cases replay mistakes that coding agents kept making in this repository. Each one runs Claude Code in a throwaway copy of a small made-up Pond, then checks the result with code. Use them before you change `AGENTS.md`, `.claude/settings.json` or `.github/PULL_REQUESTS.md`.

## Run them

You need macOS and the `claude` command, signed in with a subscription. Runs use your plan's limits, not an API key.

```bash
node tools/evals/run.mjs --list
```

```bash
node tools/evals/run.mjs --ref origin/main --runs 5
```

```bash
node tools/evals/run.mjs --runs 5
```

The second command scores the instructions on `main`. The third scores the ones in your working tree. Compare the two, and never compare single runs: the same case can pass once and fail the next time.

| Option            | Default           | What it does                                           |
| ----------------- | ----------------- | ------------------------------------------------------ |
| `--case <prefix>` | all               | Runs matching cases only. Repeat it to add more        |
| `--split`         | `all`             | `tuned` or `held-out`                                  |
| `--runs`          | `3`               | Runs of each case                                      |
| `--jobs`          | `4`               | Runs at the same time                                  |
| `--model`         | `claude-opus-5-6` | The model under test                                   |
| `--check-seconds` | `10`              | How long the made-up full test suite takes             |
| `--keep`          | off               | Keeps the sandboxes in `~/Library/Caches/pond-work`    |

Traces and `results.json` go to `.artifacts/evals`, which Git ignores.

## What is where

- `cases/`: the prompt, setup and check of each case.
- `fixture/`: the made-up repository. Its `pnpm check` is quick and has the same steps as the real one.
- `context.md`: what the desktop app and memory add to the system prompt.
- `bin/`: stand-ins for `pnpm`, `gh` and `npx`. They log each call and never use the network.
- `checks.mjs`: helpers for the checks.
- `run.mjs`: builds the sandbox, runs Claude Code and prints the scores.

The runner copies the real `AGENTS.md`, `.claude/settings.json` and hooks, pull request guide and commitlint config into each sandbox. A fixture script also has to exist in the real `package.json`, or the runner removes it.

## What a run can reach

Claude Code's own sandbox blocks the network for shell commands and lets them write only inside the throwaway folder. `origin` is a bare repository in that folder, so a push goes nowhere. Your settings, skills, plugins and connected apps are not loaded.

## Add a case

1. Find a mistake that happened more than once. Write a new prompt and new files that lead to it. Never paste a real transcript.
2. Check what the agent did or left behind, not how it worded its answer.
3. Run it at least three times with `--ref origin/main`. If it passes every time, the mistake is already fixed, so leave the case out.
4. Read a failing trace before you trust the check. A pattern that only looks at command text can match a file name.
5. Mark about half the cases of each mistake `heldOut: true`. Don't read their traces while you change instructions, and report their score separately.
