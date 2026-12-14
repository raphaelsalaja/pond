import { isJsonValue } from "@pond/schema/json";
import type { JsonObject, JsonValue } from "@pond/schema/json";
import { isMap, parseDocument, stringify } from "yaml";
import { z } from "zod";
import {
  ExcerptCommentSchema,
  ExcerptIdSchema,
  ExcerptTargetSchema,
} from "../../../shared/excerpt-contracts";
import type { Excerpt, ExcerptIssue } from "../../../shared/excerpt-contracts";

/** The Library folder Excerpts live in, beside `items/` and `memory/`. */
export const EXCERPTS_DIR = "excerpts";

/** The frontmatter `version` this build reads and writes. A newer file is left alone. */
export const EXCERPT_FORMAT_VERSION = 1;

/** The folder beside an Excerpt that holds its snapshot's images. */
export function excerptFilesDir(id: string): string {
  return `${id}.files`;
}

/** An Excerpt's file name: its id, so a copied file can't pass for the original. */
export function excerptFileName(id: string): string {
  return `${id}.md`;
}

/** The id an Excerpt file name promises, or null for any other file. */
export function excerptIdFromFileName(name: string): string | null {
  if (!name.endsWith(".md")) return null;
  const id = name.slice(0, -".md".length);
  return ExcerptIdSchema.safeParse(id).success ? id : null;
}

const DateSchema = z.iso.datetime({ offset: true });

const BaseSchema = z.object({
  version: z.number().int().positive(),
  id: ExcerptIdSchema,
  source: z.string().min(1).max(200),
  asset: z.string().min(1).max(500),
  sourceTitle: z.string().max(1000).default(""),
  sourceSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable()
    .default(null),
  capturedAt: DateSchema,
  updatedAt: DateSchema.optional(),
  actor: z.string().trim().min(1).max(100),
  comments: z.array(ExcerptCommentSchema).max(500).default([]),
});

export type ExcerptParse =
  | { ok: true; excerpt: Excerpt; extra: JsonObject }
  | { ok: false; reason: ExcerptIssue["reason"]; message: string };

const FRONTMATTER =
  /^---[ \t]*\r?\n([\s\S]*?)\r?\n?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

const KNOWN_KEYS = new Set([
  "version",
  "id",
  "kind",
  "selector",
  "source",
  "asset",
  "sourceTitle",
  "sourceSha256",
  "capturedAt",
  "updatedAt",
  "actor",
  "comments",
]);

/**
 * Reads one Excerpt file. Anything Pond can't read in full, or a newer
 * version, is reported rather than guessed at, and never rewritten. Unknown
 * keys are kept, so a newer Pond's additions survive an older one's write.
 */
export function parseExcerptFile(source: string): ExcerptParse {
  const text = source.replace(/^﻿/, "");
  const block = FRONTMATTER.exec(text);
  if (!block) {
    return {
      ok: false,
      reason: "frontmatter",
      message: "The file has no frontmatter.",
    };
  }
  const document = parseDocument(block[1] ?? "", { prettyErrors: false });
  if (document.errors.length > 0 || !isMap(document.contents)) {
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
      message: "The frontmatter has a value that isn't plain data.",
    };
  }
  const version = z.number().int().positive().safeParse(raw.data["version"]);
  if (version.success && version.data > EXCERPT_FORMAT_VERSION) {
    return {
      ok: false,
      reason: "version",
      message: `This file uses Excerpt format ${version.data}; this version of Pond reads up to ${EXCERPT_FORMAT_VERSION}.`,
    };
  }
  const base = BaseSchema.safeParse(raw.data);
  const target = ExcerptTargetSchema.safeParse(raw.data);
  const failed = !base.success
    ? base.error
    : !target.success
      ? target.error
      : null;
  if (failed || !base.success || !target.success) {
    const issue = failed?.issues[0];
    const key = issue?.path.join(".") || "frontmatter";
    return {
      ok: false,
      reason: "fields",
      message: `\`${key}\`: ${issue?.message ?? "invalid value"}`,
    };
  }
  const body = text
    .slice(block[0].length)
    .replace(/^\r?\n/, "")
    .replace(/\s+$/, "");
  const extra = Object.fromEntries(
    Object.entries(raw.data).filter(([key]) => !KNOWN_KEYS.has(key)),
  );
  const excerpt: Excerpt = {
    ...base.data,
    updatedAt: base.data.updatedAt ?? base.data.capturedAt,
    ...target.data,
    body,
  };
  return { ok: true, excerpt, extra };
}

const PlainDataSchema = z.custom<JsonValue>(isJsonValue);

/** A selector or comment list as YAML-ready data, checked to be plain. */
function plainData(
  value: Excerpt["selector"] | Excerpt["comments"],
): JsonValue {
  return PlainDataSchema.parse(structuredClone(value));
}

/** The file text for an Excerpt: frontmatter in a fixed key order, then the snapshot. */
export function serializeExcerpt(
  excerpt: Excerpt,
  extra: JsonObject = {},
): string {
  const frontmatter: JsonObject = {
    version: excerpt.version,
    id: excerpt.id,
    kind: excerpt.kind,
    source: excerpt.source,
    asset: excerpt.asset,
    sourceTitle: excerpt.sourceTitle,
    sourceSha256: excerpt.sourceSha256,
    capturedAt: excerpt.capturedAt,
    updatedAt: excerpt.updatedAt,
    actor: excerpt.actor,
    selector: plainData(excerpt.selector),
  };
  if (excerpt.comments.length > 0) {
    frontmatter["comments"] = plainData(excerpt.comments);
  }
  for (const [key, value] of Object.entries(extra)) {
    if (!KNOWN_KEYS.has(key)) frontmatter[key] = value;
  }
  const yaml = stringify(frontmatter, { lineWidth: 0 });
  const body = excerpt.body.replace(/\s+$/, "");
  return `---\n${yaml}---\n${body ? `\n${body}\n` : ""}`;
}
