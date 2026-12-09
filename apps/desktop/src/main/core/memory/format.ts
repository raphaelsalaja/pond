import { basename } from "node:path";
import { isJsonValue } from "@pond/schema/json";
import type { JsonObject, JsonValue } from "@pond/schema/json";
import { markdownTitle } from "@shared/note-document";
import { isMap, parseDocument, stringify } from "yaml";
import { z } from "zod";

/** The Library folder memory files live in, beside `items/`. */
export const MEMORY_DIR = "memory";

/** The frontmatter `version` this build reads and writes. A newer file is left alone. */
export const MEMORY_FORMAT_VERSION = 1;

export const MEMORY_KINDS = [
  "context",
  "directive",
  "preference",
  "project_status",
  "world",
  "experience",
  "observation",
  "entity",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** Kinds that hold something to know. An `entity` unit only names a person, project, place or tool that facts link to. */
export const FACT_KINDS = MEMORY_KINDS.filter(
  (kind): kind is Exclude<MemoryKind, "entity"> => kind !== "entity",
);

/** What an `entity` unit names. Kept small, so the same thing is rarely split across types. */
export const ENTITY_TYPES = ["person", "project", "place", "tool"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

/** Letters, digits, `_` and `-`, so an id is safe in a filename and a URI. */
export const MemoryIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "An id is 1 to 64 letters, digits, _ or -.");

const DateSchema = z.iso.datetime({ offset: true });

/** The fields Pond reads from a memory file's frontmatter. Other keys are kept as they are. */
const FrontmatterSchema = z.looseObject({
  version: z.number().int().positive(),
  id: MemoryIdSchema,
  kind: z.enum(MEMORY_KINDS),
  scope: z.string().trim().min(1).default("global"),
  occurredAt: DateSchema.nullable().optional(),
  recordedAt: DateSchema,
  actor: z.string().trim().min(1),
  saves: z.array(z.string().min(1)).default([]),
  supersedes: MemoryIdSchema.nullable().optional(),
});

const KNOWN_KEYS = new Set([
  "version",
  "id",
  "kind",
  "scope",
  "occurredAt",
  "recordedAt",
  "actor",
  "saves",
  "supersedes",
]);

export interface MemoryUnit {
  id: string;
  /** Relative to `memory/`, with `/` separators. */
  path: string;
  version: number;
  kind: MemoryKind;
  scope: string;
  occurredAt: string | null;
  recordedAt: string;
  actor: string;
  saves: Array<string>;
  supersedes: string | null;
  title: string;
  body: string;
  /** Frontmatter keys this build doesn't know, written back untouched. */
  extra: JsonObject;
  /** False for a plain Markdown file with no frontmatter: its id comes from its path. */
  managed: boolean;
}

const EvidenceSchema = z.object({
  chats: z.array(z.string().min(1)).catch([]),
  contradicts: z.array(MemoryIdSchema).catch([]),
  entities: z.array(MemoryIdSchema).catch([]),
});

/**
 * The evidence a unit names besides `saves`: the fish chats it comes from,
 * the units it disagrees with, and the `entity` units it's about. Each is an
 * optional frontmatter list, kept with the file's other keys, so an older
 * Pond keeps them untouched.
 */
export function memoryEvidence(unit: Pick<MemoryUnit, "extra">): {
  chats: Array<string>;
  contradicts: Array<string>;
  entities: Array<string>;
} {
  return EvidenceSchema.parse({
    chats: unit.extra["chats"] ?? [],
    contradicts: unit.extra["contradicts"] ?? [],
    entities: unit.extra["entities"] ?? [],
  });
}

const EntitySchema = z.object({
  type: z.enum(ENTITY_TYPES).nullable().catch(null),
  aliases: z.array(z.string().trim().min(1)).catch([]),
});

/** What an `entity` unit names (`entityType`) and the other names it goes by (`aliases`). */
export function memoryEntity(unit: Pick<MemoryUnit, "extra">): {
  type: EntityType | null;
  aliases: Array<string>;
} {
  return EntitySchema.parse({
    type: unit.extra["entityType"] ?? null,
    aliases: unit.extra["aliases"] ?? [],
  });
}

/** An entity's name as matched: case, spacing and punctuation at the ends don't count. */
export function entityKey(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/\s+/g, " ")
    .replaceAll(/^[\s"'“”‘’.,:;!?()]+|[\s"'“”‘’.,:;!?()]+$/g, "");
}

const MarksSchema = z.object({
  confirmedAt: DateSchema.nullable().catch(null),
  staleAt: DateSchema.nullable().catch(null),
  forgottenAt: DateSchema.nullable().catch(null),
  mergedInto: MemoryIdSchema.nullable().catch(null),
});

/** The person's corrections to a unit, kept as frontmatter keys beside its evidence. */
export type MemoryMarks = z.infer<typeof MarksSchema>;
export const MEMORY_MARK_KEYS = [
  "confirmedAt",
  "staleAt",
  "forgottenAt",
  "mergedInto",
] as const satisfies ReadonlyArray<keyof MemoryMarks>;

/**
 * What the person said about a unit: confirmed it, marked it stale, forgot it
 * or merged it into another. Like the evidence keys they're optional and kept
 * with the file's other keys, so an older Pond keeps them untouched.
 */
export function memoryMarks(unit: Pick<MemoryUnit, "extra">): MemoryMarks {
  return MarksSchema.parse({
    confirmedAt: unit.extra["confirmedAt"] ?? null,
    staleAt: unit.extra["staleAt"] ?? null,
    forgottenAt: unit.extra["forgottenAt"] ?? null,
    mergedInto: unit.extra["mergedInto"] ?? null,
  });
}

/**
 * A unit the person marked stale, forgot or merged away. Its file stays, so
 * extraction finds it and doesn't learn the same fact again, but recall and
 * chats leave it out.
 */
export function isRetired(unit: Pick<MemoryUnit, "extra">): boolean {
  const marks = memoryMarks(unit);
  return Boolean(marks.staleAt || marks.forgottenAt || marks.mergedInto);
}

/** A unit as it crosses a process boundary, such as Pond's reply to a `Pond --mcp` write. */
export const MemoryUnitSchema = z.object({
  id: MemoryIdSchema,
  path: z.string(),
  version: z.number(),
  kind: z.enum(MEMORY_KINDS),
  scope: z.string(),
  occurredAt: z.string().nullable(),
  recordedAt: z.string(),
  actor: z.string(),
  saves: z.array(z.string()),
  supersedes: z.string().nullable(),
  title: z.string(),
  body: z.string(),
  extra: z.record(z.string(), z.custom<JsonValue>(isJsonValue)),
  managed: z.boolean(),
}) satisfies z.ZodType<MemoryUnit>;

export type MemoryIssueReason = "frontmatter" | "fields" | "version";

export type MemoryParse =
  | { ok: true; unit: MemoryUnit }
  | { ok: false; reason: MemoryIssueReason; message: string };

/** The opening block, without the blank lines after it. */
const FRONTMATTER =
  /^---[ \t]*\r?\n([\s\S]*?)\r?\n?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const OPENS_FRONTMATTER = /^---[ \t]*\r?\n/;

/** The id a file without frontmatter is indexed under, so it stays the same while the file keeps its path. */
export function plainMemoryId(path: string): string {
  const slug = path
    .replace(/\.md$/i, "")
    .replaceAll(/[^A-Za-z0-9_-]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 59);
  return `file-${slug || "memory"}`;
}

function titleFor(path: string, body: string): string {
  return markdownTitle(body) ?? basename(path).replace(/\.md$/i, "");
}

/**
 * Reads one memory file. A file with no frontmatter is a plain note Pond still
 * indexes. Frontmatter that isn't YAML, misses a field, or names a newer
 * version is reported rather than guessed at, and never rewritten.
 */
export function parseMemoryFile(
  path: string,
  source: string,
  modifiedAt: Date,
): MemoryParse {
  const text = source.replace(/^﻿/, "");
  const block = FRONTMATTER.exec(text);
  if (!block) {
    if (OPENS_FRONTMATTER.test(text)) {
      return {
        ok: false,
        reason: "frontmatter",
        message: "The frontmatter has no closing `---` line.",
      };
    }
    const body = text.trim();
    return {
      ok: true,
      unit: {
        id: plainMemoryId(path),
        path,
        version: MEMORY_FORMAT_VERSION,
        kind: "context",
        scope: "global",
        occurredAt: null,
        recordedAt: modifiedAt.toISOString(),
        actor: "user",
        saves: [],
        supersedes: null,
        title: titleFor(path, body),
        body,
        extra: {},
        managed: false,
      },
    };
  }
  const document = parseDocument(block[1] ?? "", { prettyErrors: false });
  if (document.errors.length > 0) {
    return {
      ok: false,
      reason: "frontmatter",
      message: `The frontmatter isn't valid YAML: ${document.errors[0]?.message ?? "unknown error"}`,
    };
  }
  if (!isMap(document.contents)) {
    return {
      ok: false,
      reason: "frontmatter",
      message: "The frontmatter isn't a list of `key: value` fields.",
    };
  }
  const raw = z
    .record(z.string(), z.custom<JsonValue>(isJsonValue))
    .safeParse(document.toJS());
  if (!raw.success) {
    return {
      ok: false,
      reason: "frontmatter",
      message:
        "The frontmatter has a key or value that isn't plain text, a number, a list or a map.",
    };
  }
  const version = z.number().int().positive().safeParse(raw.data["version"]);
  if (version.success && version.data > MEMORY_FORMAT_VERSION) {
    return {
      ok: false,
      reason: "version",
      message: `This file uses memory format ${version.data}; this version of Pond reads up to ${MEMORY_FORMAT_VERSION}.`,
    };
  }
  const fields = FrontmatterSchema.safeParse(raw.data);
  if (!fields.success) {
    const issue = fields.error.issues[0];
    const key = issue?.path.join(".") || "frontmatter";
    return {
      ok: false,
      reason: "fields",
      message: `\`${key}\`: ${issue?.message ?? "invalid value"}`,
    };
  }
  const body = text.slice(block[0].length).trim();
  const extra = Object.fromEntries(
    Object.entries(raw.data).filter(([key]) => !KNOWN_KEYS.has(key)),
  );
  return {
    ok: true,
    unit: {
      id: fields.data.id,
      path,
      version: fields.data.version,
      kind: fields.data.kind,
      scope: fields.data.scope,
      occurredAt: fields.data.occurredAt ?? null,
      recordedAt: fields.data.recordedAt,
      actor: fields.data.actor,
      saves: fields.data.saves,
      supersedes: fields.data.supersedes ?? null,
      title: titleFor(path, body),
      body,
      extra,
      managed: true,
    },
  };
}

/** The file text for a unit: frontmatter in a fixed key order, then the Markdown body. */
export function serializeMemoryUnit(
  unit: Omit<MemoryUnit, "path" | "title" | "managed">,
): string {
  const frontmatter: JsonObject = {
    version: unit.version,
    id: unit.id,
    kind: unit.kind,
    scope: unit.scope,
  };
  if (unit.occurredAt) frontmatter["occurredAt"] = unit.occurredAt;
  frontmatter["recordedAt"] = unit.recordedAt;
  frontmatter["actor"] = unit.actor;
  frontmatter["saves"] = unit.saves;
  if (unit.supersedes) frontmatter["supersedes"] = unit.supersedes;
  for (const [key, value] of Object.entries(unit.extra)) {
    if (!KNOWN_KEYS.has(key)) frontmatter[key] = value;
  }
  const yaml = stringify(frontmatter, { lineWidth: 0 });
  const body = unit.body.trim();
  return `---\n${yaml}---\n${body ? `\n${body}\n` : ""}`;
}

/**
 * A path inside `memory/` a writer may use: relative, `/`-separated, ending in
 * `.md`, with no empty, `.` or `..` parts and no hidden files.
 */
export function isMemoryPath(path: string): boolean {
  if (!/\.md$/i.test(path) || path.includes("\\")) return false;
  const parts = path.split("/");
  return parts.every(
    (part) =>
      part.length > 0 &&
      part.length <= 255 &&
      !part.startsWith(".") &&
      part !== "..",
  );
}
