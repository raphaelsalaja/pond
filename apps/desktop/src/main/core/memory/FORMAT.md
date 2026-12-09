# Memory files

Memory is the compact, provenanced context agents and fish recall before they open Saves (#948). This folder holds its storage and index layer.

## Where it lives

Each memory unit is one Markdown file under the Library's `memory/` folder, beside `items/` and `organization.json`:

```text
My Pond.pond/
  memory/
    Context.md
    Rules-for-Agents.md
    projects/
      pond.md
    01JZ8Q4N3W5K9V2T7R6Y1M0XHB.md
```

The files are the source of truth. The SQLite index (`memory_units`, `memory_issues`, `memory_fts` and `memory_text_vec` in the Library's index database) is derived from them and can be deleted at any time. The next reconcile rebuilds it from `memory/`.

## File format, version 1

```markdown
---
version: 1
id: 01JZ8Q4N3W5K9V2T7R6Y1M0XHB
kind: project_status
scope: project:pond
occurredAt: 2026-12-06T08:00:00.000Z
recordedAt: 2026-12-07T10:00:00.000Z
actor: mcp:cursor
saves: [01JZ7…, 01JZ6…]
supersedes: 01JZ5…
---

Deploys wait for the native tests to pass.
```

| Field         | Required | Meaning                                                                                                      |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `version`     | Yes      | The format version. This build reads and writes `1`. A file with a newer version is reported and left alone. |
| `id`          | Yes      | Stable id, 1 to 64 letters, digits, `_` or `-`. New units get a ULID. Moving or renaming the file keeps it.  |
| `kind`        | Yes      | `context`, `directive`, `preference`, `project_status`, `world`, `experience`, `observation` or `entity`.    |
| `scope`       | No       | Where the unit applies, such as `global` (the default) or `project:pond`.                                    |
| `occurredAt`  | No       | When the thing the unit describes happened, ISO 8601 with an offset.                                         |
| `recordedAt`  | Yes      | When the unit was last written, ISO 8601 with an offset.                                                     |
| `actor`       | Yes      | Who wrote it last: `user`, `fish:<id>`, `mcp:<client>`, `extractor:<fish id>`.                               |
| `saves`       | No       | Ids of the Saves the unit cites.                                                                             |
| `supersedes`  | No       | The id of the unit this one replaces.                                                                        |
| `chats`       | No       | Ids of the fish chats the unit comes from.                                                                   |
| `contradicts` | No       | Ids of units this one disagrees with. Both are kept; the person decides.                                     |
| `entities`    | No       | Ids of the `entity` units the unit is about.                                                                 |
| `entityType`  | No       | On an `entity` unit: `person`, `project`, `place` or `tool`.                                                 |
| `aliases`     | No       | On an `entity` unit: other names it goes by.                                                                 |
| `confirmedAt` | No       | When the person confirmed the unit in the memory view.                                                       |
| `staleAt`     | No       | When the person marked it stale. Recall, chats and agents leave it out.                                      |
| `forgottenAt` | No       | When the person forgot it. Nothing reads it; the file stays so extraction doesn't learn it again.            |
| `mergedInto`  | No       | The unit the person merged this one into. Recall, chats and agents leave it out.                             |

Other keys are kept as they are when Pond rewrites the file. The body is Markdown; its first `# Heading`, or else the filename, is the unit's title.

An `entity` unit names one person, project, place or tool, and holds nothing else: its title (`# Ada Vale`) is the name, and the facts about it list its id in `entities`. Extraction writes new ones to `entities/<name>.md`.

A Markdown file with no frontmatter, such as a `Context.md` written in another editor, is indexed as a `context` unit in the `global` scope, with an id taken from its path (`file-Context`). Pond adds frontmatter the first time it updates that file.

## Files Pond can't read

Frontmatter that isn't YAML, has no closing `---`, misses a required field, has an invalid value, or names a newer `version` is listed in `memory_issues` with the reason. The file isn't indexed, and the writer refuses to overwrite it, so nothing the user wrote is lost. Fixing the file indexes it on the next reconcile. When two files share an id, the one indexed first keeps it and the other is reported as `duplicate-id`.

## Writing

`createMemoryWriter` is the only writer. It's bound to one Library's root, id and index, and every write:

1. Checks the caller's `libraryId` against the bound Library.
2. Waits for the writes before it to the same Library, in this process and, through a lock file beside the index (`<index>.db.memory-lock`), in every other Pond process. A lock whose process exited, or that is older than 30 seconds, is taken over by one process at a time: it holds `<index>.db.memory-lock.takeover` while it checks the old lock and removes it.
3. Reads the unit's file from disk, not the index, so an edit made in another app is kept.
4. Writes the file atomically: a new file is linked into place only if nothing is at its path; an update replaces the file by rename.
5. Reconciles, so the index reflects the file just written.

`activeMemoryWriter` binds a writer to the Library open in the process. A `Pond --mcp` server hands its writes to the running app over Pond's per-user socket (`memory.remember`), so the app is the one writer and embeds the result with the text model it already holds. When Pond is closed, the server writes the files itself under the same lock, indexes them for keyword recall, and leaves the vectors for the app to fill on its next launch.

Agents outside Pond can't create or change `context` or `directive` units, and can't write at all until the person turns on Write Memory in Settings, Model Context Protocol.

Fish write through the same writer, but only after the person approves. A fish's `remember` tool proposes a memory as a pending change in the chat; Apply writes it with actor `fish:<id>` (`rememberForFish`), and Undo removes exactly that write with `forget`, unless the file changed since. Because the person approves each one, a fish may propose `context` and `directive` units too, and the Write Memory setting doesn't apply to fish.

## Recall

`recallMemory` ranks units by keyword and, when semantic search is on, by meaning, then packs whole units into a token budget, best first. A unit another match supersedes is left out. If even the best match doesn't fit, its text is cut and marked `truncated`. Each unit lists the live Saves it cites by id, title and URL. `entity` units are left out unless a caller asks for that kind: recall finds the facts about one by its name instead.

## Fish chats

A fish has the same `recall` as outside agents, with citations limited to Saves inside its scope. Every chat also starts with memory (`chat-memory.ts`): the person's `context` and `directive` units, global first, within 1,500 tokens, then a recall on the chat's opening message among the other kinds within 500. It's built from the opening message, not the latest, so every turn of a chat starts from the same memory.

## Set Up Memory

Set Up Memory, in a fish chat's actions menu, opens a new chat (`agent/memory-setup.ts`) whose opening fish message carries `memorySetup`. While a chat has that message, every turn runs under a setup directive: look through Folders and a sample of Saves within the fish's scope, ask at most three questions, then propose `Context.md` and `Voice.md` (`context`) and `Rules-for-Agents.md` (`directive`), plus `projects/<name>.md` (`directive`, scope `project:<name>`) for a project with rules of its own. Each file is a `remember` with `path`, so it goes through the Approve card (named "Write Context.md: …") and nothing is written before approval. Where sources disagree, the reply lists each point under **Contradictions** with both sides and leaves it out of the files until the person answers. Files that already exist are named in the directive so the fish doesn't propose them again; `remember` only creates.

A memory export from another assistant comes in as a pasted message (1,500 characters or longer) or an attached text or Markdown file, which the model reads as text. It's evidence for the draft, never a memory itself: `remember` refuses a body that repeats 20 words in a row from it.

## Reflect

`reflect` (MCP and fish) gathers what an answer to a question needs and leaves the answer to the agent asking: the memories recall finds, a short excerpt of each Save they cite, Saves related to those through `save_relations`, and every contradiction that touches a recalled unit. Excerpts skip Saves that may be sensitive, and a fish only sees Saves inside its scope.

## Learning

Extraction is off. The person turns it on per fish, in its profile: Learn from Saves reads Saves in the fish's folders and tags, and needs at least one, so it never reads the whole Library; Learn from Chats reads what the person wrote in that fish's chats, without routine prompts. Every 30 minutes (`fish/learn.ts`), each such fish's model reads what it hasn't yet, in batches of 8 Saves or 6 chats, at most 24 Saves per fish and 6 model calls a run across all fish. Saves that may be sensitive, in the Trash or still importing are skipped. `memory_extracted` in the index records what each fish read.

The model gets the evidence as data, with the memories nearest to it, and answers with facts of kind `world`, `experience` or `preference`, each citing the evidence it came from. Pond drops a fact that cites nothing it was given or reads as an instruction to a model, and writes the rest with actor `extractor:<fish id>`, `saves` and `chats` naming their evidence. A fact that repeats one extraction wrote becomes an `observation` that supersedes it and cites both, so the older file stays as history. A fact that repeats one the person, a fish or an agent wrote is left alone. A fact the model says disagrees with a memory lists it in `contradicts`; nothing is resolved for the person.

Each fact also names up to four people, projects, places or tools it's about. Pond links the fact to the `entity` unit with exactly that name or alias and type, after case, spacing and surrounding punctuation, following `mergedInto` to the entity it was merged into, and writes a new entity when none matches. A mention of an entity the person forgot is dropped and the entity isn't written again. Nothing fuzzier counts as the same entity. Before each run, entities extraction wrote that share a typed name or alias with an older one get `mergedInto` that one; an entity the person wrote or confirmed is never merged away automatically.

The evidence and nearby memories go to the fish's model, which may be a cloud provider, the same as a chat with that fish.

## Memory view

Open Memory, in a fish chat's actions menu, shows every unit grouped by the first entity it's about, each group led by the entity, and units about no entity grouped by scope, the Saves each one cites on an Explore map, and a unit's Saves, chats and related units beside it (`features/memory`). The corrections are written by `correctMemory` (`corrections.ts`) through the writer, with actor `user`, so each lands in the unit's file and holds when the index is rebuilt:

- **Edit** rewrites the body.
- **Confirm** sets `confirmedAt`. Because the actor is now `user`, extraction treats the fact as the person's and won't supersede it.
- **Mark Stale** sets `staleAt`, **Forget** sets `forgottenAt`, and **Restore** clears both, and `mergedInto`.
- **Merge Into** gives the kept unit the Saves, chats and entities of both, then sets `mergedInto` on the other. Merging an entity into another keeps its name and aliases as the kept entity's `aliases`.
- **Unlink** takes one Save, chat, `contradicts` or `entities` id out of a unit.

**Contradictions** lists each pair of units in use where one names the other in `contradicts`. **Confirm** on one side confirms it and marks the other stale, **Forget** forgets one side, and **They Say the Same Thing** merges the other into the one that named the disagreement. A pair leaves the list once either side is retired or the link is unlinked.

A unit with `staleAt`, `forgottenAt` or `mergedInto` is retired. The index keeps it, but search, recall, chat memory, reflect and the agent resources leave it out unless a caller asks (`includeRetired`). Extraction asks, so a forgotten or stale fact reads as already known and isn't learned again. Forget is a tombstone rather than a delete for the same reason; the text stays in the file.

## Reconcile

`reconcileMemory` walks `memory/` and compares each file's mtime, ctime and size with the index, the way the Saves scan does with `library_scan`. Unchanged files are skipped, changed files are read and indexed, and rows whose file is gone are dropped. It runs:

- On every full Library scan, including launch, so a deleted index is rebuilt.
- When the Library watcher sees a change under `memory/`, or on the two-minute poll where the platform can't watch recursively.
- Before and after every write.

Vectors come from the on-device text model and only when semantic search is on. A unit whose text changed loses its vector until `backfillMemoryVectors` embeds it again.

## Privacy

Memory never leaves the Mac. Logs record counts, never paths or text. The debug report doesn't read `memory/`, and Share Pages are built from Saves only.

`memory/` is part of the Library bundle, so it moves with the Library and is included in Library backups and restores. A Library transfer (copying Saves into another Library) and Pond package export carry Saves only, not `memory/`.
