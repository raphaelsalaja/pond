import type {
  HealthCountKey,
  HealthFileCheck,
  HealthIntegrityIssue,
  LibraryHealthOverview,
  MediaWarmSnapshot,
} from "@shared/library-health-contracts";
import type { LibraryRepairKind } from "@shared/library-repair-contracts";
import type { DownloadHealthRow } from "@/features/downloads/health";
import { humanizeError, isDownloadStopped } from "@/features/downloads/health";
import type { EnrichmentFailure } from "@/features/enrichment/status";
import { formatBytes, formatNumber, formatPlural } from "@/shared/lib/format";

export type HealthStatus =
  | "healthy"
  | "pending"
  | "processing"
  | "deferred"
  | "blocked"
  | "failed"
  | "terminal"
  | "damaged"
  | "unverified"
  | "unchecked";

export type HealthGroup = "files" | "media" | "downloads";

export type HealthCategoryId =
  | "originals"
  | "previews"
  | "records"
  | "file-names"
  | "duplicates"
  | "index"
  | "posters"
  | "processing"
  | "downloads";

export type HealthResolution =
  | "repair"
  | "retry"
  | "wait"
  | "user"
  | "trash"
  | "download"
  | "refresh";

export interface HealthEntry {
  id: string;
  saveId: string;
  title: string;
  status: HealthStatus;
  resolution: HealthResolution;
  summary: string;
  expected: string;
  found: string;
  reason: string | null;
  originals: "usable" | "unusable" | "none" | "unknown";
  files: ReadonlyArray<HealthFileCheck>;
  attempts: { count: number; max: number | null } | null;
  nextAttemptAt: number | null;
  repair: LibraryRepairKind | null;
  openable: boolean;
  /** Replaces the generic next step when this entry needs its own instructions. */
  nextStep?: string;
}

export interface HealthCategory {
  id: HealthCategoryId;
  group: HealthGroup;
  title: string;
  status: HealthStatus;
  total: number;
  attention: number;
  progress: number;
  entries: ReadonlyArray<HealthEntry>;
  checked: boolean;
}

export interface HealthInput {
  overview: LibraryHealthOverview | null;
  downloads: ReadonlyArray<DownloadHealthRow>;
  enrichment: {
    inflight: number;
    failures: ReadonlyArray<EnrichmentFailure>;
    missingIds: ReadonlySet<string>;
  };
  title: (saveId: string) => string | null;
  device: string;
}

export const STATUS_LABELS = {
  healthy: "Healthy",
  pending: "Pending",
  processing: "Processing",
  deferred: "Deferred",
  blocked: "Blocked",
  failed: "Failed",
  terminal: "Won't Retry",
  damaged: "Needs Attention",
  unverified: "Couldn't Verify",
  unchecked: "Not Checked",
} satisfies Record<HealthStatus, string>;

export const RESOLUTION_LABELS = {
  repair: "Repair it from this page.",
  retry: "Retry it from this page.",
  wait: "Pond tries again on its own.",
  user: "Needs you to fix it outside Pond.",
  trash: "Move it to Trash from this page.",
  download: "Download the video from this page.",
  refresh: "Refresh it from this page.",
} satisfies Record<HealthResolution, string>;

/** Worst first, so a category takes the status of its most urgent entry. */
const SEVERITY: ReadonlyArray<HealthStatus> = [
  "terminal",
  "damaged",
  "failed",
  "blocked",
  "unverified",
  "deferred",
  "processing",
  "pending",
  "healthy",
  "unchecked",
];

const ATTENTION = new Set<HealthStatus>([
  "terminal",
  "damaged",
  "failed",
  "blocked",
  "unverified",
]);

function needsAttention(status: HealthStatus): boolean {
  return ATTENTION.has(status);
}

function worstStatus(statuses: Iterable<HealthStatus>): HealthStatus {
  let worst = SEVERITY.length - 1;
  for (const status of statuses) {
    worst = Math.min(worst, SEVERITY.indexOf(status));
  }
  return SEVERITY[worst] ?? "unchecked";
}

const FINDINGS = {
  ok: "is intact",
  missing: "is missing",
  unsafe: "isn't a regular file",
  empty: "is empty",
  size: "has the wrong size",
  hash: "changed since it was saved",
  error: "couldn't be read",
  undecodable: "can't be opened as an image",
  mismatch: "shows a different image",
  rename: "has a name other computers can't store",
  invalid: "can't be parsed",
  stale: "doesn't match the index",
  unreadable: "couldn't be read",
} satisfies Record<HealthFileCheck["finding"], string>;

function fileName(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return path.slice(slash + 1);
}

export function describeFinding(file: HealthFileCheck): string {
  return `${fileName(file.path)} ${FINDINGS[file.finding]}`;
}

export function describeSize(size: number | null): string {
  return size === null ? "—" : formatBytes(size);
}

function foundFromFiles(files: ReadonlyArray<HealthFileCheck>): string {
  const problems = files.filter((file) => file.finding !== "ok");
  if (problems.length === 0) return "Every file checked out.";
  const shown = problems.slice(0, 2).map(describeFinding).join(". ");
  const extra = problems.length - 2;
  if (extra <= 0) return `${shown}.`;
  const more = formatPlural(extra, {
    one: "more file has",
    other: "more files have",
  });
  return `${shown}. ${more} problems.`;
}

const INTEGRITY = {
  "invalid-content": {
    category: "originals",
    expected: "Original files that match their saved size and checksum.",
  },
  thumbnails: {
    category: "previews",
    expected: "A thumbnail made from the Save's original file.",
  },
  "save-metadata": {
    category: "records",
    expected: "A stored record that matches the library index.",
  },
  "physical-file-names": {
    category: "file-names",
    expected: "File names that every computer can store.",
  },
  "eagle-previews": {
    category: "duplicates",
    expected: "One Save for each Eagle item.",
  },
} satisfies Record<
  LibraryRepairKind,
  { category: HealthCategoryId; expected: string }
>;

function integrityEntry(issue: HealthIntegrityIssue): HealthEntry {
  const invalidContent = issue.kind === "invalid-content";
  const duplicate = issue.kind === "eagle-previews";
  return {
    id: `${issue.kind}:${issue.saveId}`,
    saveId: issue.saveId,
    title: issue.title?.trim() || issue.saveId,
    status: "damaged",
    resolution: invalidContent ? "trash" : "repair",
    summary: issue.summary,
    expected: INTEGRITY[issue.kind].expected,
    found: duplicate
      ? "A second Save holding only the preview."
      : foundFromFiles(issue.files),
    reason: invalidContent
      ? `${issue.detail} Move it to Trash only if you don't need this Save. Restore the files from a backup first to keep it.`
      : duplicate
        ? `${issue.detail} Moving it to Trash leaves the original untouched.`
        : issue.detail,
    originals: issue.originals,
    files: issue.files,
    attempts: null,
    nextAttemptAt: null,
    repair: issue.kind,
    openable: true,
  };
}

function checkCategory(
  id: HealthCategoryId,
  title: string,
  overview: LibraryHealthOverview | null,
  entries: ReadonlyArray<HealthEntry>,
  total: number,
): HealthCategory {
  const checked = overview?.check !== null && overview?.check !== undefined;
  return {
    id,
    group: "files",
    title,
    status: !checked
      ? "unchecked"
      : entries.length === 0 && total === 0
        ? "healthy"
        : worstStatus(entries.map((entry) => entry.status)),
    total,
    attention: total,
    progress: 0,
    entries,
    checked,
  };
}

function fileCategories(input: HealthInput): Array<HealthCategory> {
  const check = input.overview?.check ?? null;
  const issues = (kind: LibraryRepairKind) =>
    (check?.issues ?? [])
      .filter((issue) => issue.kind === kind)
      .map(integrityEntry);
  const count = (key: HealthCountKey) => check?.counts[key] ?? 0;
  const unverified: Array<HealthEntry> = (check?.unverified ?? []).map(
    (save) => ({
      id: `unverified:${save.saveId}`,
      saveId: save.saveId,
      title: save.title?.trim() || save.saveId,
      status: "unverified",
      resolution: "user",
      summary: "Pond couldn't check this Save",
      expected: "Files Pond can read.",
      found: save.reason,
      reason: "Check that the library folder is reachable, then recheck it.",
      originals: "unknown",
      files: [],
      attempts: null,
      nextAttemptAt: null,
      repair: null,
      openable: true,
    }),
  );
  return [
    checkCategory(
      "originals",
      "Original Files",
      input.overview,
      [...issues("invalid-content"), ...unverified],
      count("invalid-content") + count("unverified"),
    ),
    checkCategory(
      "previews",
      "Thumbnails",
      input.overview,
      issues("thumbnails"),
      count("thumbnails"),
    ),
    checkCategory(
      "records",
      "Save Records",
      input.overview,
      issues("save-metadata"),
      count("save-metadata"),
    ),
    checkCategory(
      "file-names",
      "File Names",
      input.overview,
      issues("physical-file-names"),
      count("physical-file-names"),
    ),
    checkCategory(
      "duplicates",
      "Eagle Previews",
      input.overview,
      issues("eagle-previews"),
      count("eagle-previews"),
    ),
    indexCategory(
      input,
      new Set(issues("invalid-content").map((entry) => entry.saveId)),
    ),
  ];
}

const INDEX_ENTRIES = {
  missing: {
    summary: "Save folder is gone from disk",
    expected: "This Save's folder in the library.",
    found: "The folder is gone.",
    nextStep:
      "Restore the folder from a backup, or open the Save and move it to Trash.",
  },
  unreadable: {
    summary: "Stored record can't be read",
    expected: "A stored record Pond can read.",
    found: "info.json is missing or can't be parsed.",
    nextStep:
      "Restore the folder's info.json from a backup, then check the library again.",
  },
  orphan: {
    summary: "Folder isn't in the library index",
    expected: "Every Save folder listed in the library index.",
    found: "This folder isn't in the index.",
    nextStep: "Rescan Library adds the folder back to the index.",
  },
} as const;

/** A folder outside the index has no Save to name it, so show the folder Finder shows. */
function folderName(saveId: string): string {
  return `${saveId}.info`;
}

/** `trashable` Saves already sit under Original Files with a Move to Trash action, so a missing folder isn't counted twice. */
function indexCategory(
  input: HealthInput,
  trashable: ReadonlySet<string>,
): HealthCategory {
  const check = input.overview?.check ?? null;
  const index = check?.index ?? null;
  const entry = (
    saveId: string,
    kind: "orphan" | "missing" | "unreadable",
  ): HealthEntry => ({
    id: `index-${kind}:${saveId}`,
    saveId,
    title:
      (kind === "missing" ? input.title(saveId) : null) ?? folderName(saveId),
    status: "damaged",
    resolution: kind === "orphan" ? "repair" : "user",
    summary: INDEX_ENTRIES[kind].summary,
    expected: INDEX_ENTRIES[kind].expected,
    found: INDEX_ENTRIES[kind].found,
    reason: null,
    originals: kind === "missing" ? "unusable" : "unknown",
    files: [],
    attempts: null,
    nextAttemptAt: null,
    repair: null,
    openable: kind === "missing",
    nextStep: INDEX_ENTRIES[kind].nextStep,
  });
  const entries = index
    ? [
        ...index.missing
          .filter((id) => !trashable.has(id))
          .map((id) => entry(id, "missing")),
        ...index.unreadable.map((id) => entry(id, "unreadable")),
        ...index.orphans.map((id) => entry(id, "orphan")),
      ]
    : [];
  const unverified =
    check !== null && (index === null || check.indexError !== null);
  return {
    id: "index",
    group: "files",
    title: "Library Index",
    status:
      check === null
        ? "unchecked"
        : unverified
          ? "unverified"
          : entries.length === 0
            ? "healthy"
            : "damaged",
    total: entries.length,
    attention: unverified ? Math.max(1, entries.length) : entries.length,
    progress: 0,
    entries,
    checked: check !== null,
  };
}

function pauseReason(media: MediaWarmSnapshot, device: string): string {
  switch (media.pauseReason) {
    case "battery":
      return `Waits until ${device} is plugged in.`;
    case "thermal":
      return `Waits until ${device} cools down.`;
    case "active":
      return `Waits until ${device} is idle.`;
    default:
      return "Pond makes posters in the background.";
  }
}

function posterCategory(input: HealthInput): HealthCategory {
  const media = input.overview?.media ?? null;
  const check = input.overview?.check ?? null;
  const failed = new Map(
    (media?.failures ?? [])
      .filter((failure) => failure.kind === "poster")
      .map((failure) => [failure.saveId, failure]),
  );
  const active = new Set(media?.activeSaveIds ?? []);
  const deferred =
    media?.state === "paused-system" || media?.state === "paused-user";
  const ids = new Set([
    ...failed.keys(),
    ...active,
    ...(check?.posters ?? []).map((gap) => gap.saveId),
  ]);
  const gaps = new Map((check?.posters ?? []).map((gap) => [gap.saveId, gap]));
  const entries: Array<HealthEntry> = [...ids].map((saveId) => {
    const failure = failed.get(saveId);
    const gap = gaps.get(saveId);
    const status: HealthStatus = failure
      ? "failed"
      : active.has(saveId)
        ? "processing"
        : deferred
          ? "deferred"
          : "pending";
    const title =
      failure?.title?.trim() ||
      gap?.title?.trim() ||
      input.title(saveId) ||
      saveId;
    return {
      id: `poster:${saveId}`,
      saveId,
      title,
      status,
      resolution: failure ? "retry" : "wait",
      summary: failure
        ? "Couldn't make a poster"
        : status === "processing"
          ? "Making a poster"
          : "Waiting for a poster",
      expected: "A poster for each video.",
      found: gap
        ? `${formatNumber(gap.posters)} of ${formatNumber(gap.videos)} posters.`
        : failure
          ? "No poster yet."
          : "Making it now.",
      reason: failure
        ? failure.error
        : status === "deferred" && media
          ? media.state === "paused-user"
            ? "You paused media preparation."
            : pauseReason(media, input.device)
          : status === "pending" && media
            ? pauseReason(media, input.device)
            : null,
      originals: "unknown",
      files: [],
      attempts: null,
      nextAttemptAt: null,
      repair: null,
      openable: true,
    };
  });
  const attention = entries.filter((entry) => entry.status === "failed").length;
  const remaining = check ? check.counts.posters : 0;
  const progress = Math.max(
    entries.length - attention,
    remaining - attention,
    0,
  );
  return {
    id: "posters",
    group: "media",
    title: "Video Posters",
    status:
      entries.length > 0
        ? worstStatus(entries.map((entry) => entry.status))
        : check
          ? "healthy"
          : "unchecked",
    total: attention + progress,
    attention,
    progress,
    entries,
    checked: check !== null || entries.length > 0,
  };
}

function processingCategory(input: HealthInput): HealthCategory {
  const failures = input.enrichment.failures.filter(
    (failure) => !input.enrichment.missingIds.has(failure.saveId),
  );
  const entries: Array<HealthEntry> = failures.map((failure) => ({
    id: `processing:${failure.key}`,
    saveId: failure.saveId,
    title:
      failure.title?.trim() || input.title(failure.saveId) || failure.saveId,
    status: "failed",
    resolution: "retry",
    summary: `${taskLabel(failure.task)} couldn't finish`,
    expected: `${taskLabel(failure.task)} made on ${input.device}.`,
    found: "Processing stopped before it finished.",
    reason: failure.reason.trim() || null,
    originals: "unknown",
    files: [],
    attempts: null,
    nextAttemptAt: null,
    repair: null,
    openable: true,
  }));
  const inflight = input.enrichment.inflight;
  return {
    id: "processing",
    group: "media",
    title: "On-Device Processing",
    status:
      entries.length > 0 ? "failed" : inflight > 0 ? "processing" : "healthy",
    total: entries.length + inflight,
    attention: entries.length,
    progress: inflight,
    entries,
    checked: true,
  };
}

const TASK_LABELS = new Map<string, string>([
  ["caption", "Image Captions"],
  ["ocr", "Text in Images"],
  ["transcript", "Transcription"],
  ["clip", "Visual Similarity"],
  ["aesthetic", "Style Labels"],
  ["sensitive-content", "Sensitive Content"],
  ["autoTitle", "Generated Titles"],
  ["suggestedTags", "Suggested Tags"],
  ["textEmbedding", "Semantic Search"],
]);

function taskLabel(task: string): string {
  return TASK_LABELS.get(task) ?? task;
}

const USER_DEFERRALS = new Set([
  "auth_required",
  "source_paused",
  "queue_paused",
]);

function downloadStatus(item: DownloadHealthRow): HealthStatus | null {
  const { row } = item;
  if (isDownloadStopped(row, false, item.gate)) return "blocked";
  switch (row.status) {
    case "running":
      return "processing";
    case "waiting":
      return "pending";
    case "retrying":
      return "failed";
    case "parked":
      return USER_DEFERRALS.has(row.task?.deferredReason ?? "") ||
        item.gate?.reason === "auth_required"
        ? "blocked"
        : "deferred";
    case "blocked":
      return "blocked";
    case "failed":
      return "failed";
    case "dead":
      return "terminal";
    case "cancelled":
    case "skipped":
    case "complete":
      return null;
  }
}

function missingVideoSummary(error: string, saveId: string): string {
  const summary = humanizeError(error);
  const suffix = ` for ${saveId}`;
  return summary.endsWith(suffix) ? summary.slice(0, -suffix.length) : summary;
}

/** Why a video never made it in decides whether retrying is a choice, a fix, or a dead end. */
function missingVideoCauseCopy(
  cause: "oversized" | "terminal" | "interrupted",
) {
  switch (cause) {
    /** Only listed once the limit no longer rules the video out. */
    case "oversized":
      return {
        summary: "Skipped by an earlier size limit",
        status: "blocked" as const,
        resolution: "download" as const,
        reason:
          "This video was over the size limit when Pond skipped it, and that limit has changed since. Download Video tries it again.",
      };
    case "terminal":
      return {
        summary: null,
        status: "terminal" as const,
        resolution: "refresh" as const,
        reason:
          "Pond can't download this video. Refresh reads the post again; if the video is gone for good, the poster is all that remains.",
      };
    case "interrupted":
      return {
        summary: null,
        status: "failed" as const,
        resolution: "download" as const,
        reason:
          "The download kept stopping and ran out of retries. Download Video starts it again.",
      };
  }
}

function downloadResolution(
  item: DownloadHealthRow,
  status: HealthStatus,
): HealthResolution {
  if (item.row.status === "failed" || item.row.status === "dead") {
    return "retry";
  }
  if (status === "blocked") return "user";
  return "wait";
}

function downloadsCategory(input: HealthInput): HealthCategory {
  const entries: Array<HealthEntry> = [];
  for (const item of input.downloads) {
    const status = downloadStatus(item);
    if (!status) continue;
    const { row } = item;
    const attempts = row.task?.attempts ?? row.attempts;
    entries.push({
      id: `download:${row.id}`,
      saveId: row.saveId,
      title: row.name || input.title(row.saveId) || row.saveId,
      status,
      resolution: downloadResolution(item, status),
      summary: row.error ?? item.reason ?? "Not finished",
      expected: "Every file downloaded and saved.",
      found:
        row.status === "running" && row.progress !== null
          ? `${Math.round(row.progress * 100)}% downloaded.`
          : row.stage
            ? `Stopped at ${row.stage.toLowerCase()}.`
            : "Not finished.",
      reason: item.reason,
      originals: "unknown",
      files: [],
      attempts:
        attempts > 0
          ? { count: attempts, max: row.task?.maxAttempts ?? null }
          : null,
      nextAttemptAt:
        row.status === "failed" || row.status === "dead"
          ? null
          : (row.nextRunAt ?? null),
      repair: null,
      openable: true,
    });
  }
  const activeSaveIds = new Set(entries.map((entry) => entry.saveId));
  for (const missing of input.overview?.missingVideos ?? []) {
    if (activeSaveIds.has(missing.saveId)) continue;
    const cause = missingVideoCauseCopy(missing.cause);
    entries.push({
      id: `missing-video:${missing.saveId}`,
      saveId: missing.saveId,
      title:
        missing.title?.trim() || input.title(missing.saveId) || missing.saveId,
      status: cause.status,
      resolution: cause.resolution,
      summary:
        cause.summary ?? missingVideoSummary(missing.error, missing.saveId),
      expected: "Every video downloaded and saved.",
      found:
        missing.found === 0
          ? "No video file."
          : `${formatNumber(missing.found)} of ${formatNumber(missing.expected)} videos.`,
      reason: cause.reason,
      originals: "unknown",
      files: [],
      attempts: { count: missing.attempts, max: missing.maxAttempts },
      nextAttemptAt: null,
      repair: null,
      openable: true,
    });
  }
  for (const missing of input.overview?.missingMedia ?? []) {
    if (activeSaveIds.has(missing.saveId)) continue;
    entries.push({
      id: `missing-media:${missing.saveId}`,
      saveId: missing.saveId,
      title:
        missing.title?.trim() || input.title(missing.saveId) || missing.saveId,
      status: "terminal",
      resolution: "refresh",
      summary: "Some files couldn't be downloaded",
      expected: "Every file downloaded and saved.",
      found: `${formatNumber(missing.found)} of ${formatNumber(missing.expected)} files.`,
      reason:
        "The site didn't serve the missing files. Refresh reads the post again.",
      originals: "unknown",
      files: [],
      attempts: null,
      nextAttemptAt: null,
      repair: null,
      openable: true,
    });
  }
  const attention = entries.filter((entry) =>
    needsAttention(entry.status),
  ).length;
  return {
    id: "downloads",
    group: "downloads",
    title: "Downloads",
    status:
      entries.length === 0
        ? "healthy"
        : worstStatus(entries.map((entry) => entry.status)),
    total: entries.length,
    attention,
    progress: entries.length - attention,
    entries,
    checked: true,
  };
}

export function categoryFact(id: HealthCategoryId, device: string): string {
  switch (id) {
    case "originals":
      return "Compares each original file with its saved size and checksum.";
    case "previews":
      return "Looks for thumbnails that are missing, damaged, or out of date.";
    case "records":
      return "Compares the record in each Save folder with the library index.";
    case "file-names":
      return "Finds file names that other computers can't store.";
    case "duplicates":
      return "Finds Eagle previews that came in as Saves of their own.";
    case "index":
      return "Matches the Save folders on disk with the library index.";
    case "posters":
      return `Pond makes a poster for each video while ${device} is idle.`;
    case "processing":
      return `Captions, text, and transcripts made on ${device}.`;
    case "downloads":
      return "Saves that are still downloading, waiting, or stopped.";
  }
}

export function statusBreakdown(
  entries: ReadonlyArray<HealthEntry>,
): Array<[HealthStatus, number]> {
  const counts = new Map<HealthStatus, number>();
  for (const entry of entries) {
    counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
  }
  return SEVERITY.flatMap((status) => {
    const count = counts.get(status);
    return count ? [[status, count]] : [];
  });
}

export function buildHealthCategories(
  input: HealthInput,
): Array<HealthCategory> {
  return [
    ...fileCategories(input),
    posterCategory(input),
    processingCategory(input),
    downloadsCategory(input),
  ];
}

export function healthTotals(categories: ReadonlyArray<HealthCategory>) {
  let attention = 0;
  let progress = 0;
  for (const category of categories) {
    attention += category.attention;
    progress += category.progress;
  }
  return { attention, progress };
}
