import {
  link,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import type Database from "better-sqlite3";
import { ulid } from "ulid";
import { z } from "zod";
import {
  isMemoryPath,
  MEMORY_DIR,
  MEMORY_MARK_KEYS,
  MEMORY_FORMAT_VERSION,
  ENTITY_TYPES,
  MEMORY_KINDS,
  MemoryIdSchema,
  MemoryUnitSchema,
  parseMemoryFile,
  serializeMemoryUnit,
} from "./format";
import type { MemoryKind, MemoryUnit } from "./format";
import { getMemoryUnit, reconcileMemory } from "./memory-index";
import { withMemoryLock } from "./memory-lock";

const DateSchema = z.iso.datetime({ offset: true });

/**
 * One write to `memory/`. With `id` it updates that unit and keeps every field
 * it doesn't name; without, it creates a unit at `path`, or `<id>.md`.
 * `libraryId` must name the Library the writer is bound to, so a caller that
 * outlived a Library switch can't write into the next one.
 */
export const RememberInputSchema = z.object({
  libraryId: z.string().min(1),
  id: MemoryIdSchema.optional(),
  path: z
    .string()
    .refine(isMemoryPath, "Use a relative path inside memory/ ending in .md.")
    .optional(),
  kind: z.enum(MEMORY_KINDS).optional(),
  scope: z.string().trim().min(1).optional(),
  body: z.string(),
  actor: z.string().trim().min(1),
  occurredAt: DateSchema.nullable().optional(),
  saves: z.array(z.string().min(1)).optional(),
  supersedes: MemoryIdSchema.nullable().optional(),
  /** Fish chats the unit comes from, as `chats` in the frontmatter. */
  chats: z.array(z.string().min(1)).optional(),
  /** Units this one disagrees with, as `contradicts`. Both stay; the person decides. */
  contradicts: z.array(MemoryIdSchema).optional(),
  /** The `entity` units this unit is about, as `entities`. */
  entities: z.array(MemoryIdSchema).optional(),
  /** For an `entity` unit: what it names, as `entityType`, and its other names, as `aliases`. */
  entity: z
    .object({
      type: z.enum(ENTITY_TYPES),
      aliases: z.array(z.string().trim().min(1).max(120)).max(20),
    })
    .optional(),
  /** The person's corrections. A date or id sets the key; null removes it. */
  marks: z
    .object({
      confirmedAt: DateSchema.nullable().optional(),
      staleAt: DateSchema.nullable().optional(),
      forgottenAt: DateSchema.nullable().optional(),
      mergedInto: MemoryIdSchema.nullable().optional(),
    })
    .optional(),
});
export type RememberInput = z.input<typeof RememberInputSchema>;

export const RememberResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), unit: MemoryUnitSchema }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type RememberResult = z.infer<typeof RememberResultSchema>;

/**
 * Takes back one unit, such as a memory a fish wrote that the person undid.
 * With `recordedAt`, only while the file still holds that write, so an edit
 * made since is kept.
 */
export const ForgetInputSchema = z.object({
  libraryId: z.string().min(1),
  id: MemoryIdSchema,
  recordedAt: DateSchema.optional(),
});
export type ForgetInput = z.input<typeof ForgetInputSchema>;

export type ForgetResult = { ok: true } | { ok: false; error: string };

type Written = { ok: true; id: string } | { ok: false; error: string };

export interface MemoryWriterBinding {
  root: string;
  libraryId: string;
  sqlite: Database.Database;
  /**
   * A lock file every process writing this Library's memory shares, beside
   * the index rather than in the Library so it never syncs. Without one, writes
   * only wait for writes in this process.
   */
  lockPath?: string;
  now?: () => Date;
}

export interface RememberOptions {
  /**
   * Kinds this caller may neither create nor change, checked against the file
   * on disk. Agents outside Pond can't rewrite `context` or `directive` units,
   * which every other agent reads as the person's own words.
   */
  refuseKinds?: ReadonlyArray<MemoryKind>;
}

export interface MemoryWriter {
  readonly libraryId: string;
  remember(
    input: RememberInput,
    options?: RememberOptions,
  ): Promise<RememberResult>;
  forget(input: ForgetInput): Promise<ForgetResult>;
}

/** Writes to one Library's `memory/` run one at a time, whichever writer asked. */
const queues = new Map<string, Promise<unknown>>();

function serialized<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(run, run);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
  return next;
}

function absolutePath(root: string, path: string): string {
  return join(root, MEMORY_DIR, ...path.split("/"));
}

/** Replaces a file in one step, so another app or a crash never sees half of it. */
async function replaceFile(target: string, text: string): Promise<void> {
  const temp = join(dirname(target), `.memory-${ulid()}.tmp`);
  try {
    await writeFile(temp, text, "utf8");
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

/** Creates a file only if nothing is at its path, so a new unit never replaces one written meanwhile. */
async function createFile(target: string, text: string): Promise<boolean> {
  await mkdir(dirname(target), { recursive: true });
  const temp = join(dirname(target), `.memory-${ulid()}.tmp`);
  try {
    await writeFile(temp, text, "utf8");
    await link(temp, target);
    return true;
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "EEXIST") {
      return false;
    }
    throw cause;
  } finally {
    await rm(temp, { force: true });
  }
}

/** The evidence keys this write names, for the frontmatter beside `saves`. */
function evidenceKeys(
  input: z.output<typeof RememberInputSchema>,
): MemoryUnit["extra"] {
  const keys: MemoryUnit["extra"] = {};
  if (input.chats) keys["chats"] = input.chats;
  if (input.contradicts) keys["contradicts"] = input.contradicts;
  if (input.entities) keys["entities"] = input.entities;
  if (input.entity) {
    keys["entityType"] = input.entity.type;
    keys["aliases"] = input.entity.aliases;
  }
  for (const key of MEMORY_MARK_KEYS) {
    const value = input.marks?.[key];
    if (value) keys[key] = value;
  }
  return keys;
}

/** The file's other keys, without the marks this write removes. */
function keptKeys(
  extra: MemoryUnit["extra"],
  input: z.output<typeof RememberInputSchema>,
): MemoryUnit["extra"] {
  return Object.fromEntries(
    Object.entries(extra).filter(
      ([key]) =>
        !MEMORY_MARK_KEYS.some(
          (mark) => mark === key && input.marks?.[mark] === null,
        ),
    ),
  );
}

function refusedKind(
  kind: MemoryKind,
  options: RememberOptions,
): string | null {
  return options.refuseKinds?.includes(kind)
    ? `Only the person can write ${kind} memory. Ask them to edit it in Pond.`
    : null;
}

async function update(
  binding: MemoryWriterBinding,
  input: z.output<typeof RememberInputSchema> & { id: string },
  now: Date,
  options: RememberOptions,
): Promise<Written> {
  const indexed = getMemoryUnit(binding.sqlite, input.id);
  if (!indexed) {
    return { ok: false, error: "No memory has that id." };
  }
  if (input.path && input.path !== indexed.path) {
    return { ok: false, error: "A memory keeps its path when it's updated." };
  }
  const target = absolutePath(binding.root, indexed.path);
  const [text, stamp] = await Promise.all([
    readFile(target, "utf8").catch(() => null),
    stat(target).catch(() => null),
  ]);
  if (text === null || !stamp) {
    return { ok: false, error: "That memory's file is gone." };
  }
  /** Read from disk, not the index, so an edit made in another app since the last scan is kept. */
  const current = parseMemoryFile(indexed.path, text, stamp.mtime);
  if (!current.ok) {
    return {
      ok: false,
      error: `Pond won't overwrite ${indexed.path}: ${current.message}`,
    };
  }
  if (current.unit.id !== input.id) {
    return { ok: false, error: "That memory's file changed; try again." };
  }
  const unit = current.unit;
  const refused =
    refusedKind(unit.kind, options) ??
    (input.kind ? refusedKind(input.kind, options) : null);
  if (refused) return { ok: false, error: refused };
  await replaceFile(
    target,
    serializeMemoryUnit({
      ...unit,
      version: MEMORY_FORMAT_VERSION,
      kind: input.kind ?? unit.kind,
      scope: input.scope ?? unit.scope,
      occurredAt:
        input.occurredAt === undefined ? unit.occurredAt : input.occurredAt,
      recordedAt: now.toISOString(),
      actor: input.actor,
      saves: input.saves ?? unit.saves,
      supersedes:
        input.supersedes === undefined ? unit.supersedes : input.supersedes,
      body: input.body,
      extra: { ...keptKeys(unit.extra, input), ...evidenceKeys(input) },
    }),
  );
  return { ok: true, id: indexed.id };
}

async function create(
  binding: MemoryWriterBinding,
  input: z.output<typeof RememberInputSchema>,
  now: Date,
  options: RememberOptions,
): Promise<Written> {
  if (!input.kind) {
    return { ok: false, error: "A new memory needs a kind." };
  }
  const refused = refusedKind(input.kind, options);
  if (refused) return { ok: false, error: refused };
  if (!input.body.trim()) {
    return { ok: false, error: "A new memory needs some text." };
  }
  const id = ulid();
  const path = input.path ?? `${id}.md`;
  const created = await createFile(
    absolutePath(binding.root, path),
    serializeMemoryUnit({
      id,
      version: MEMORY_FORMAT_VERSION,
      kind: input.kind,
      scope: input.scope ?? "global",
      occurredAt: input.occurredAt ?? null,
      recordedAt: now.toISOString(),
      actor: input.actor,
      saves: input.saves ?? [],
      supersedes: input.supersedes ?? null,
      body: input.body,
      extra: evidenceKeys(input),
    }),
  );
  if (!created) {
    return {
      ok: false,
      error: `${path} already exists; pass its id to update it.`,
    };
  }
  return { ok: true, id };
}

async function remove(
  binding: MemoryWriterBinding,
  input: z.output<typeof ForgetInputSchema>,
): Promise<ForgetResult> {
  const indexed = getMemoryUnit(binding.sqlite, input.id);
  /** Already gone, by another app or an earlier Undo: nothing is left to take back. */
  if (!indexed) return { ok: true };
  const target = absolutePath(binding.root, indexed.path);
  const [text, stamp] = await Promise.all([
    readFile(target, "utf8").catch(() => null),
    stat(target).catch(() => null),
  ]);
  if (text === null || !stamp) return { ok: true };
  const current = parseMemoryFile(indexed.path, text, stamp.mtime);
  if (!current.ok || current.unit.id !== input.id) {
    return { ok: false, error: "That memory's file changed; it was kept." };
  }
  if (input.recordedAt && current.unit.recordedAt !== input.recordedAt) {
    return {
      ok: false,
      error: "This memory changed since. Your newer edit was kept.",
    };
  }
  await rm(target, { force: true });
  return { ok: true };
}

/**
 * The one way Pond writes memory. Bound to a Library's root, id and index:
 * every write checks the caller's `libraryId`, runs after the writes before
 * it, in this process and, through the lock, in every other, lands in the
 * file first, and is read back into the index from the file, so the index
 * never holds anything the file doesn't.
 */
export function createMemoryWriter(binding: MemoryWriterBinding): MemoryWriter {
  const locked = async <T extends RememberResult | ForgetResult>(
    run: () => Promise<T>,
  ): Promise<T | { ok: false; error: string }> => {
    if (!binding.lockPath) return run();
    const held = await withMemoryLock(binding.lockPath, run);
    return held.locked
      ? held.value
      : { ok: false, error: "Another process kept memory locked; try again." };
  };
  return {
    libraryId: binding.libraryId,
    remember(raw, options = {}) {
      return serialized(binding.root, () =>
        locked(async (): Promise<RememberResult> => {
          const input = RememberInputSchema.safeParse(raw);
          if (!input.success) {
            return {
              ok: false,
              error:
                input.error.issues[0]?.message ?? "That memory isn't valid.",
            };
          }
          if (input.data.libraryId !== binding.libraryId) {
            return {
              ok: false,
              error: "That memory is for a different Library.",
            };
          }
          await reconcileMemory(binding.sqlite, binding.root);
          const now = binding.now?.() ?? new Date();
          const written = input.data.id
            ? await update(
                binding,
                { ...input.data, id: input.data.id },
                now,
                options,
              )
            : await create(binding, input.data, now, options);
          if (!written.ok) return written;
          await reconcileMemory(binding.sqlite, binding.root);
          const unit = getMemoryUnit(binding.sqlite, written.id);
          return unit
            ? { ok: true, unit }
            : {
                ok: false,
                error: "Pond wrote the memory but couldn't index it.",
              };
        }),
      );
    },
    forget(raw) {
      return serialized(binding.root, () =>
        locked(async (): Promise<ForgetResult> => {
          const input = ForgetInputSchema.safeParse(raw);
          if (!input.success) {
            return { ok: false, error: "That memory id isn't valid." };
          }
          if (input.data.libraryId !== binding.libraryId) {
            return {
              ok: false,
              error: "That memory is for a different Library.",
            };
          }
          await reconcileMemory(binding.sqlite, binding.root);
          const removed = await remove(binding, input.data);
          await reconcileMemory(binding.sqlite, binding.root);
          return removed;
        }),
      );
    },
  };
}
