import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { saves } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import {
  isAuxiliaryKind,
  isOriginalImageKind,
  POSTER_KIND,
  isTextCardThumbnailPath,
  isThumbnailKind,
  thumbnailFilename,
} from "@shared/save-file-names";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type {
  HealthFileCheck,
  HealthFileFinding,
  HealthOriginals,
} from "../../shared/library-health-contracts";
import type {
  LibraryRepairIssue,
  LibraryRepairKind,
} from "../../shared/library-repair-contracts";
import { getDb } from "../db";
import { canonicalSourceId } from "../lib/duplicate-source-id";
import { libraryRoot, saveDirIn } from "../paths";
import {
  renderThumbnail,
  thumbnailLooksLikeSource,
  thumbnailSource,
} from "./save-thumbnail-file";
import {
  libraryMediaMetadata,
  readLibraryMedia,
  readLibraryMediaRange,
} from "./storage/library-media-storage";

type SaveFile = Save["files"][number];
export type IntegritySave = Pick<
  Save,
  "id" | "title" | "source" | "sourceId" | "url" | "files"
>;
export type RepairSave = IntegritySave & Pick<Save, "deletedAt">;

export interface IntegrityEvidence {
  originals: HealthOriginals;
  files: Array<HealthFileCheck>;
}

export interface InternalLibraryRepairIssue extends LibraryRepairIssue {
  fingerprint: string;
  evidence: IntegrityEvidence;
  action:
    | {
        kind: "thumbnail";
        source: string;
        destination: string;
      }
    | {
        kind: "physical-file-names";
        renames: Array<{ from: string; to: string }>;
      }
    | { kind: "invalid-content" }
    | { kind: "save-metadata" }
    | { kind: "eagle-previews"; originalId: string };
}

export interface LibraryIntegrityRuntime {
  root(): string;
  listSaves(): Promise<Array<IntegritySave>>;
  getSave(id: string): Promise<RepairSave | null>;
  inspectPayload(path: string, expected: SaveFile): Promise<PayloadInspection>;
  canRenderThumbnail(path: string): Promise<boolean>;
  /** Null when either image can't be decoded, so the scan never flags what it couldn't compare. */
  thumbnailMatchesSource?(
    thumbnailPath: string,
    sourcePath: string,
  ): Promise<boolean | null>;
  readInfo(path: string): Promise<InfoInspection>;
  /** The Eagle Save a `<name>_thumbnail` Save was exported from, or null when it isn't one. */
  eaglePreviewOriginal?(
    saveId: string,
  ): Promise<{ id: string; title: string | null } | null>;
}

async function thumbnailMatchesSource(
  thumbnailPath: string,
  sourcePath: string,
): Promise<boolean | null> {
  const [thumbnail, source] = await Promise.all([
    readLibraryMedia(thumbnailPath).catch(() => null),
    readLibraryMedia(sourcePath).catch(() => null),
  ]);
  if (!thumbnail || !source) return null;
  return thumbnailLooksLikeSource(thumbnail, source);
}

export interface PayloadInspection {
  ok: boolean;
  size: number | null;
  sha256: string | null;
  reason: "ok" | "missing" | "unsafe" | "empty" | "size" | "hash" | "error";
}

export type InfoInspection =
  | { status: "valid"; value: RepairInfo; fingerprint: string }
  | { status: "invalid"; fingerprint: string }
  | { status: "missing" }
  | { status: "unreadable" };

const RepairInfoSchema = z.object({
  id: z.string(),
  source: z.string(),
  sourceId: z.string(),
  url: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      size: z.number(),
      sha256: z.string(),
    }),
  ),
});
type RepairInfo = z.infer<typeof RepairInfoSchema>;

const defaultRuntime: LibraryIntegrityRuntime = {
  root: libraryRoot,
  async listSaves() {
    const db = await getDb();
    return db.select().from(saves).where(isNull(saves.deletedAt)).all();
  },
  async getSave(id) {
    const db = await getDb();
    return db.select().from(saves).where(eq(saves.id, id)).get() ?? null;
  },
  inspectPayload,
  async canRenderThumbnail(path) {
    return (await renderThumbnail(path).catch(() => null)) !== null;
  },
  thumbnailMatchesSource,
  async eaglePreviewOriginal(saveId) {
    return findEaglePreviewOriginal(await getDb(), saveId);
  },
  async readInfo(path) {
    let decoded: Buffer;
    try {
      decoded = await readFile(path);
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return { status: "missing" };
      }
      return { status: "unreadable" };
    }
    const fingerprint = createHash("sha256").update(decoded).digest("hex");
    let raw: unknown;
    try {
      raw = JSON.parse(decoded.toString("utf8"));
    } catch {
      return { status: "invalid", fingerprint };
    } finally {
      decoded.fill(0);
    }
    const parsed = RepairInfoSchema.safeParse(raw);
    return parsed.success
      ? { status: "valid", value: parsed.data, fingerprint }
      : { status: "invalid", fingerprint };
  },
};

export async function scanLibraryIntegrity(input: {
  kind: LibraryRepairKind;
  saveIds?: ReadonlyArray<string>;
  signal?: AbortSignal;
  onProgress?: (processed: number, total: number) => void;
  runtime?: LibraryIntegrityRuntime;
}): Promise<Array<InternalLibraryRepairIssue>> {
  const runtime = input.runtime ?? defaultRuntime;
  const rows = input.saveIds
    ? await scopedSaves(input.saveIds, runtime)
    : await runtime.listSaves();
  const issues: Array<InternalLibraryRepairIssue> = [];
  for (const [index, row] of rows.entries()) {
    throwIfAborted(input.signal);
    const issue = await inspectSaveIntegrity({
      kind: input.kind,
      row,
      runtime,
    });
    if (issue) issues.push(issue);
    input.onProgress?.(index + 1, rows.length);
  }
  return issues;
}

async function scopedSaves(
  saveIds: ReadonlyArray<string>,
  runtime: LibraryIntegrityRuntime,
): Promise<Array<IntegritySave>> {
  const rows: Array<IntegritySave> = [];
  for (const id of new Set(saveIds)) {
    const row = await runtime.getSave(id);
    if (row && !row.deletedAt) rows.push(row);
  }
  return rows;
}

export async function inspectCurrentSaveIntegrity(input: {
  kind: LibraryRepairKind;
  saveId: string;
  runtime?: LibraryIntegrityRuntime;
}): Promise<InternalLibraryRepairIssue | null> {
  const runtime = input.runtime ?? defaultRuntime;
  const row = await runtime.getSave(input.saveId);
  if (!row) return null;
  return inspectSaveIntegrity({ kind: input.kind, row, runtime });
}

export async function inspectSaveIntegrity(input: {
  kind: LibraryRepairKind;
  row: IntegritySave;
  runtime: LibraryIntegrityRuntime;
}): Promise<InternalLibraryRepairIssue | null> {
  switch (input.kind) {
    case "thumbnails":
      return inspectThumbnail(input.row, input.runtime);
    case "physical-file-names":
      return inspectPhysicalNames(input.row, input.runtime);
    case "invalid-content":
      return inspectInvalidContent(input.row, input.runtime);
    case "save-metadata":
      return inspectSaveMetadata(input.row, input.runtime);
    case "eagle-previews":
      return inspectEaglePreview(input.row, input.runtime);
  }
}

export function findEaglePreviewOriginal(
  db: Awaited<ReturnType<typeof getDb>>,
  saveId: string,
): { id: string; title: string | null } | null {
  const row = db.select().from(saves).where(eq(saves.id, saveId)).get();
  if (
    !row ||
    row.deletedAt ||
    row.importedFrom !== "eagle" ||
    row.mediaType !== "image"
  ) {
    return null;
  }
  const name = eaglePreviewName(row.title);
  if (!name) return null;
  return (
    db
      .select({ id: saves.id, title: saves.title })
      .from(saves)
      .where(
        and(
          ne(saves.id, saveId),
          isNull(saves.deletedAt),
          eq(saves.importedFrom, "eagle"),
          sql`lower(${saves.title}) = ${name.toLowerCase()}`,
        ),
      )
      .get() ?? null
  );
}

export function eaglePreviewName(title: string | null): string | null {
  const match = /^(.+)_thumbnail$/iu.exec(title?.trim() ?? "");
  return match?.[1]?.trim() || null;
}

async function inspectEaglePreview(
  row: IntegritySave,
  runtime: LibraryIntegrityRuntime,
): Promise<InternalLibraryRepairIssue | null> {
  if (!eaglePreviewName(row.title) || !runtime.eaglePreviewOriginal) {
    return null;
  }
  const original = await runtime.eaglePreviewOriginal(row.id);
  if (!original) return null;
  return issue({
    kind: "eagle-previews",
    row,
    evidence: { originals: "usable", files: [] },
    summary: "Duplicate of an Eagle preview",
    detail: `Eagle exported this preview of “${original.title ?? "Untitled"}” as its own item.`,
    observed: { files: fileFacts(row.files), originalId: original.id },
    action: { kind: "eagle-previews", originalId: original.id },
  });
}

async function inspectThumbnail(
  row: IntegritySave,
  runtime: LibraryIntegrityRuntime,
): Promise<InternalLibraryRepairIssue | null> {
  const directory = saveDirIn(runtime.root(), row.id);
  const thumbnails = row.files.filter((file) => isThumbnailKind(file.kind));
  const healthy: Array<SaveFile> = [];
  const inspections = new Map<SaveFile, PayloadInspection>();
  const findings = new Map<SaveFile, HealthFileFinding>();
  for (const thumbnail of thumbnails) {
    const path = safePayloadPath(directory, thumbnail.path);
    const inspection = await runtime.inspectPayload(path, thumbnail);
    inspections.set(thumbnail, inspection);
    if (!inspection.ok) findings.set(thumbnail, inspection.reason);
    else if (await runtime.canRenderThumbnail(path)) healthy.push(thumbnail);
    else findings.set(thumbnail, "undecodable");
  }
  const sourceCandidate = thumbnailSource(row.files);
  if (!sourceCandidate) return null;
  const source = row.files.find(
    (file) =>
      file.path === sourceCandidate.path && file.kind === sourceCandidate.kind,
  );
  if (!source) return null;
  const sourcePath = safePayloadPath(directory, source.path);
  const mismatched =
    healthy.length > 0 &&
    (await thumbnailsMismatch(healthy, source, sourcePath, directory, runtime));
  if (healthy.length > 0 && !mismatched) return null;
  const sourceInspection = await runtime.inspectPayload(sourcePath, source);
  if (!sourceInspection.ok || !(await runtime.canRenderThumbnail(sourcePath))) {
    return null;
  }
  const destination = thumbnailFilename(source.path);
  const thumbnailInspections = thumbnails.map(
    (file) => inspections.get(file) ?? failedPayload("error"),
  );
  const observed = {
    files: fileFacts(row.files),
    source: sourceInspection,
    thumbnails: thumbnailInspections,
    destination,
  };
  const thumbnailChecks: Array<HealthFileCheck> =
    thumbnails.length === 0
      ? [
          {
            path: destination,
            kind: "thumbnail",
            expectedSize: null,
            foundSize: null,
            finding: "missing",
          },
        ]
      : thumbnails.map((file) => ({
          ...fileCheck(file, inspections.get(file) ?? failedPayload("error")),
          finding: findings.get(file) ?? (mismatched ? "mismatch" : "ok"),
        }));
  return issue({
    kind: "thumbnails",
    row,
    evidence: {
      originals: "usable",
      files: [fileCheck(source, sourceInspection), ...thumbnailChecks],
    },
    summary: mismatched
      ? "Thumbnail doesn't match this save"
      : thumbnails.length === 0
        ? "Thumbnail is missing"
        : "Thumbnail is damaged",
    detail: mismatched
      ? "The thumbnail shows a different image than this save's media. Pond makes a new one from the original file."
      : "Pond makes a new thumbnail from the original file.",
    observed,
    action: { kind: "thumbnail", source: source.path, destination },
  });
}

function isVisualMedia(file: SaveFile): boolean {
  return (
    file.kind === POSTER_KIND ||
    file.kind === "video" ||
    isOriginalImageKind(file.kind) ||
    file.mimeType?.startsWith("image/") === true ||
    file.mimeType?.startsWith("video/") === true
  );
}

/** Comparison reads the whole source into memory, so it is limited to stills of a bounded size. */
const MAX_COMPARED_SOURCE_BYTES = 64 * 1024 * 1024;

function isComparableStill(file: SaveFile): boolean {
  return (
    (file.kind === POSTER_KIND || isOriginalImageKind(file.kind)) &&
    file.size <= MAX_COMPARED_SOURCE_BYTES
  );
}

/** A text card only renders for saves without visual media, so one beside a poster or image is stale. */
async function thumbnailsMismatch(
  thumbnails: Array<SaveFile>,
  source: SaveFile,
  sourcePath: string,
  directory: string,
  runtime: LibraryIntegrityRuntime,
): Promise<boolean> {
  for (const thumbnail of thumbnails) {
    if (thumbnail.custom) return false;
    if (isTextCardThumbnailPath(thumbnail.path)) {
      if (isVisualMedia(source)) return true;
      continue;
    }
    if (!isComparableStill(source)) continue;
    const matches = await runtime.thumbnailMatchesSource?.(
      safePayloadPath(directory, thumbnail.path),
      sourcePath,
    );
    if (matches === false) return true;
  }
  return false;
}

async function inspectPhysicalNames(
  row: IntegritySave,
  runtime: LibraryIntegrityRuntime,
): Promise<InternalLibraryRepairIssue | null> {
  const directory = saveDirIn(runtime.root(), row.id);
  const occupied = new Set(row.files.map((file) => file.path.toLowerCase()));
  const changes: Array<{
    from: string;
    to: string;
    payload: PayloadInspection;
  }> = [];
  const checks: Array<HealthFileCheck> = [];
  for (const file of row.files) {
    if (file.path !== basename(file.path) || validPhysicalName(file.path)) {
      continue;
    }
    const payload = await runtime.inspectPayload(
      safePayloadPath(directory, file.path),
      file,
    );
    if (!payload.ok) continue;
    const to = availablePhysicalName(file.path, occupied);
    occupied.add(to.toLowerCase());
    changes.push({ from: file.path, to, payload });
    checks.push({
      ...fileCheck(file, payload),
      finding: "rename",
      renameTo: to,
    });
  }
  if (changes.length === 0) return null;
  return issue({
    kind: "physical-file-names",
    row,
    evidence: { originals: "usable", files: checks },
    summary:
      changes.length === 1
        ? "1 file name needs renaming"
        : `${changes.length} file names need renaming`,
    detail: changes.map((change) => `${change.from} → ${change.to}`).join(", "),
    observed: { files: fileFacts(row.files), changes },
    action: {
      kind: "physical-file-names",
      renames: changes.map(({ from, to }) => ({ from, to })),
    },
  });
}

async function inspectInvalidContent(
  row: IntegritySave,
  runtime: LibraryIntegrityRuntime,
): Promise<InternalLibraryRepairIssue | null> {
  const originals = row.files.filter((file) => !isAuxiliaryKind(file.kind));
  /** A source format with no binary original is valid; only a recorded original can be damaged. */
  if (originals.length === 0) return null;
  const directory = saveDirIn(runtime.root(), row.id);
  const payloads = await Promise.all(
    originals.map((file) =>
      runtime.inspectPayload(safePayloadPath(directory, file.path), file),
    ),
  );
  if (payloads.some((payload) => payload.ok)) return null;
  return issue({
    kind: "invalid-content",
    row,
    evidence: {
      originals: "unusable",
      files: originals.map((file, index) =>
        fileCheck(file, payloads[index] ?? failedPayload("error")),
      ),
    },
    summary: "Files are missing or damaged",
    detail:
      "Every original file is missing, empty, or changed since it was saved.",
    observed: { files: fileFacts(row.files), payloads },
    action: { kind: "invalid-content" },
  });
}

async function inspectSaveMetadata(
  row: IntegritySave,
  runtime: LibraryIntegrityRuntime,
): Promise<InternalLibraryRepairIssue | null> {
  if (row.files.length === 0) return null;
  const directory = saveDirIn(runtime.root(), row.id);
  const payloads = await Promise.all(
    row.files.map((file) =>
      runtime.inspectPayload(safePayloadPath(directory, file.path), file),
    ),
  );
  if (payloads.some((payload) => !payload.ok)) return null;
  const info = await runtime.readInfo(join(directory, "info.json"));
  if (info.status === "valid" && metadataMatches(row, info.value)) return null;
  return issue({
    kind: "save-metadata",
    row,
    evidence: {
      originals: "usable",
      files: [
        {
          path: "info.json",
          kind: "record",
          expectedSize: null,
          foundSize: null,
          finding: info.status === "valid" ? "stale" : info.status,
        },
      ],
    },
    summary: "Save record is out of date",
    detail:
      "The record stored with this save is missing or doesn't match your library.",
    observed: { files: fileFacts(row.files), payloads, info },
    action: { kind: "save-metadata" },
  });
}

async function inspectPayload(
  path: string,
  expected: SaveFile,
): Promise<PayloadInspection> {
  try {
    const itemRoot = resolve(path, "..");
    const resolved = resolve(path);
    if (
      !resolved.startsWith(`${itemRoot}${sep}`) &&
      resolved !== join(itemRoot, basename(path))
    ) {
      return failedPayload("unsafe");
    }
    const file = await lstat(path);
    if (!file.isFile() || file.isSymbolicLink()) return failedPayload("unsafe");
    const metadata = await libraryMediaMetadata(path);
    if (metadata.originalSize === 0) {
      return failedPayload("empty");
    }
    if (metadata.originalSize !== expected.size) {
      return {
        ok: false,
        size: metadata.originalSize,
        sha256: null,
        reason: "size",
      };
    }
    const hash = createHash("sha256");
    for await (const chunk of readLibraryMediaRange({
      path,
      start: 0,
      endExclusive: metadata.originalSize,
    })) {
      hash.update(chunk);
      chunk.fill(0);
    }
    const sha256 = hash.digest("hex");
    return {
      ok: !expected.sha256 || sha256 === expected.sha256,
      size: metadata.originalSize,
      sha256,
      reason: !expected.sha256 || sha256 === expected.sha256 ? "ok" : "hash",
    };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return failedPayload("missing");
    }
    return failedPayload("error");
  }
}

function safePayloadPath(directory: string, path: string): string {
  const target = resolve(directory, path);
  const rel = relative(resolve(directory), target);
  if (!path || rel === ".." || rel.startsWith(`..${sep}`)) {
    return join(directory, "__unsafe_payload__");
  }
  return target;
}

function failedPayload(
  reason: Exclude<PayloadInspection["reason"], "ok">,
): PayloadInspection {
  return { ok: false, size: null, sha256: null, reason };
}

function metadataMatches(row: IntegritySave, info: RepairInfo): boolean {
  return (
    info.id === row.id &&
    info.source === row.source &&
    info.sourceId === canonicalSourceId(row.sourceId) &&
    info.url === row.url &&
    JSON.stringify(info.files) ===
      JSON.stringify(
        row.files.map((file) => ({
          path: file.path,
          size: file.size,
          sha256: file.sha256,
        })),
      )
  );
}

const RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/iu;

function reservedName(stem: string): boolean {
  return RESERVED_NAME.test(stem.split(".")[0] ?? "");
}

function validPhysicalName(name: string): boolean {
  const stem = name.replace(/[. ]+$/u, "");
  if (
    !stem ||
    Array.from(name).some(invalidPhysicalCharacter) ||
    stem !== name
  ) {
    return false;
  }
  return !reservedName(stem);
}

function availablePhysicalName(name: string, occupied: Set<string>): string {
  const extension = Array.from(extname(name))
    .filter((character) => !invalidPhysicalCharacter(character))
    .join("")
    .replace(/[. ]+$/u, "");
  const rawStem = name.slice(0, name.length - extname(name).length);
  let stem = rawStem
    .normalize("NFKC")
    .split("")
    .map((character) => (invalidPhysicalCharacter(character) ? "-" : character))
    .join("")
    .replaceAll(/-+/gu, "-")
    .replaceAll(/[. ]+$/gu, "")
    .slice(0, 180);
  if (!stem) stem = "file";
  if (reservedName(stem)) stem = `file-${stem}`;
  let candidate = `${stem}${extension}`;
  let suffix = 2;
  while (occupied.has(candidate.toLowerCase())) {
    candidate = `${stem}-${suffix}${extension}`;
    suffix += 1;
  }
  return candidate;
}

function invalidPhysicalCharacter(character: string): boolean {
  return (
    character.charCodeAt(0) <= 31 || String.raw`<>:"/\|?*`.includes(character)
  );
}

function fileFacts(files: ReadonlyArray<SaveFile>) {
  return files.map((file) => ({
    kind: file.kind,
    path: file.path,
    size: file.size,
    sha256: file.sha256,
  }));
}

function fileCheck(
  file: SaveFile,
  inspection: PayloadInspection,
): HealthFileCheck {
  return {
    path: file.path,
    kind: file.kind,
    expectedSize: file.size,
    foundSize: inspection.size,
    finding: inspection.reason,
  };
}

function issue(input: {
  kind: LibraryRepairKind;
  row: IntegritySave;
  summary: string;
  detail: string;
  evidence: IntegrityEvidence;
  observed: unknown;
  action: InternalLibraryRepairIssue["action"];
}): InternalLibraryRepairIssue {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        kind: input.kind,
        saveId: input.row.id,
        row: {
          title: input.row.title,
          source: input.row.source,
          sourceId: input.row.sourceId,
          url: input.row.url,
          files: fileFacts(input.row.files),
        },
        observed: input.observed,
      }),
    )
    .digest("hex");
  return {
    id: `${input.kind}:${input.row.id}`,
    kind: input.kind,
    saveId: input.row.id,
    title: input.row.title,
    summary: input.summary,
    detail: input.detail,
    fingerprint,
    evidence: input.evidence,
    action: input.action,
  };
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException("Repair canceled.", "AbortError");
}

export const libraryIntegrityRuntime = defaultRuntime;
