# @pond/cli

Use Pond from scripts, terminals, and local agents. The CLI connects to Pond's
authenticated loopback API. It never opens Library databases or files
directly.

## Install

The CLI isn't on npm yet. It comes in the next release. Until then, build it
from this repository:

```bash
pnpm install
cd packages/cli
pnpm build && pnpm pack
npm install --global ./pond-cli-*.tgz
```

Open Pond Settings, copy the Local API token, then authorize the CLI:

```bash
pond auth authorize --token <token>
pond doctor
```

## Examples

```bash
pond saves search typography --md
pond saves get <id> --json
pond download https://example.com
printf '%s\n' https://example.com https://example.org | pond download --stdin
pond libraries list --json
pond saves update <id> --library <library-id> --args '{"operation":{"kind":"tags","tags":["read-later"],"mode":"add"}}' --yes
pond folders list --table
pond schema --json --compact
```

`--library` reads and organizes a Library that isn't open in Pond's window. It
works for Saves, Folders and tags, on Libraries with Search Library or Edit
Library on under Pond Settings, Model Context Protocol.

Run `pond help` or `pond <command> --help` for the full command surface.
Structured output includes a schema version. Stdout contains data, while
progress and diagnostics use stderr.

Destructive commands use Pond's operation previews. Interactive terminals can
confirm a preview. Automation must pass `--yes`.
