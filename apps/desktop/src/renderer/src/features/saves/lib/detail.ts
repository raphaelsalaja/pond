import { IMPORT_ORIGIN_LABELS } from "@pond/schema/import-origin";
import { messages } from "@shared/i18n";
import { collectInfoRows } from "@/features/saves/lib/info-rows";
import { getSourceLabel } from "@/features/saves/lib/source-labels";
import { isHttpUrl } from "@/features/saves/lib/url-list";
import type { Save } from "@/features/saves/types";
import { fieldLabel, presetLabel } from "@/features/search/field-labels";
import { accountDisplayName, findAccountRef } from "@/features/search/query";
import type { AccountRef } from "@/features/search/query";

const t = messages("saveDetails");

type RowKind = "author" | "account" | "platform" | "url" | "text";

export interface DetailRow {
  id: string;
  label: string;
  value: string;
  kind: RowKind;
  href?: string;
  accountId?: string;
  avatarUrl?: string | null;
  watch?: boolean;
  folder?: boolean;
}

const DETAIL_GROUPS = [
  {
    title: "Origin",
    ids: ["author", "from", "platform", "url", "importedFrom", "list"],
  },
  {
    title: "File",
    ids: [
      "type",
      "duration",
      "dimensions",
      "size",
      "container",
      "videoCodec",
      "audioCodec",
      "bitrate",
      "colorSpace",
      "id",
    ],
  },
  {
    title: "Camera",
    ids: [
      "cameraMake",
      "cameraModel",
      "lensModel",
      "focalLength",
      "aperture",
      "exposureTime",
      "iso",
    ],
  },
  { title: "Dates", ids: ["taken", "published", "imported", "modified"] },
  {
    title: "Activity",
    ids: [
      "views",
      "likes",
      "comments",
      "retweets",
      "quotes",
      "bookmarks",
      "shares",
    ],
  },
] as const;

export interface DetailGroup {
  title: string;
  rows: Array<DetailRow>;
}

function asHttpUrl(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function profileUrlFromHandle(source: string, handle: string): string | null {
  const h = encodeURIComponent(handle.replace(/^@/, ""));
  if (!h) return null;
  if (source === "instagram") return `https://www.instagram.com/${h}/`;
  if (source === "twitter") return `https://x.com/${h}`;
  if (source === "threads") return `https://www.threads.com/@${h}`;
  if (source === "reddit") return `https://www.reddit.com/user/${h}/`;
  if (source === "tiktok") return `https://www.tiktok.com/@${h}`;
  if (source === "pinterest") return `https://www.pinterest.com/${h}/`;
  if (source === "arena") return `https://www.are.na/${h}`;
  if (source === "youtube") return `https://www.youtube.com/@${h}`;
  if (source === "tumblr") return `https://www.tumblr.com/${h}`;
  if (source === "savee") return `https://savee.com/${h}/`;
  if (source === "behance") return `https://www.behance.net/${h}`;
  if (source === "vimeo") return `https://vimeo.com/${h}`;
  if (source === "dribbble") return `https://dribbble.com/${h}`;
  if (source === "unsplash") return `https://unsplash.com/@${h}`;
  if (source === "linkedin") return `https://www.linkedin.com/in/${h}/`;
  if (source === "facebook") return `https://www.facebook.com/${h}`;
  if (source === "bluesky") return `https://bsky.app/profile/${h}`;
  return null;
}

export function pickAuthorProfileUrl(
  save: Pick<Save, "source" | "rawJson">,
): string | null {
  const capture = save.rawJson?.capture;
  const fromCapture = asHttpUrl(capture?.author?.profileUrl);
  if (fromCapture) return fromCapture;

  const fromYtdlp =
    asHttpUrl(save.rawJson?.ytdlp?.channel_url) ??
    asHttpUrl(save.rawJson?.ytdlp?.uploader_url);
  if (fromYtdlp) return fromYtdlp;

  const handle = capture?.author?.handle?.trim();
  if (!handle) return null;
  return profileUrlFromHandle(save.source, handle);
}

function pickFromRow(
  save: Pick<Save, "accountId">,
  refs: ReadonlyArray<AccountRef>,
): DetailRow | null {
  const id = save.accountId?.trim();
  if (!id) return null;
  const ref = findAccountRef(id, refs);
  if (!ref) return null;
  const row: DetailRow = {
    id: "from",
    label: ref.folder
      ? t("rowFolderLabel")
      : ref.watch
        ? t("rowWatchLabel")
        : fieldLabel("account"),
    value: accountDisplayName(ref),
    kind: "account",
    accountId: ref.id,
  };
  if (ref.avatarUrl) row.avatarUrl = ref.avatarUrl;
  if (ref.watch) row.watch = true;
  if (ref.folder) row.folder = true;
  return row;
}

/** Brand names stay as written; Pond's own Web and Local read in the interface language. */
function platformLabel(source: string): string {
  if (source === "local") return t("localSourceName");
  if (source === "web") return t("webSourceName");
  return getSourceLabel(source);
}

export function collectIdentityRows(
  save: Save,
  refs: ReadonlyArray<AccountRef> = [],
): Array<DetailRow> {
  const rows: Array<DetailRow> = [
    { id: "id", label: t("rowIdLabel"), value: save.id, kind: "text" },
  ];
  if (save.author) {
    const author: DetailRow = {
      id: "author",
      label: t("rowPostedByLabel"),
      value: save.author,
      kind: "author",
    };
    const href = pickAuthorProfileUrl(save);
    if (href) author.href = href;
    rows.push(author);
  }
  const from = pickFromRow(save, refs);
  if (from) rows.push(from);
  rows.push({
    id: "platform",
    label: fieldLabel("source"),
    value: platformLabel(save.source),
    kind: "platform",
  });
  if (isHttpUrl(save.url)) {
    rows.push({
      id: "url",
      label: fieldLabel("url"),
      value: save.url,
      kind: "url",
    });
  }
  if (save.importedFrom) {
    rows.push({
      id: "importedFrom",
      label: fieldLabel("importedFrom"),
      value: presetLabel("importedFrom", {
        id: save.importedFrom,
        label: IMPORT_ORIGIN_LABELS[save.importedFrom],
      }),
      kind: "text",
    });
  }
  for (const row of collectInfoRows(save)) {
    rows.push({ ...row, kind: "text" });
  }
  return rows;
}

export function groupDetailRows(rows: Array<DetailRow>): Array<DetailGroup> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const placed = new Set<string>();
  const groups: Array<DetailGroup> = [];

  for (const group of DETAIL_GROUPS) {
    const next = group.ids.flatMap((id) => {
      const row = byId.get(id);
      if (!row) return [];
      placed.add(id);
      return [row];
    });
    if (next.length === 0) continue;
    groups.push({ title: group.title, rows: next });
  }

  const leftover = rows.filter((row) => !placed.has(row.id));
  if (leftover.length > 0) {
    const file = groups.find((group) => group.title === "File");
    if (file) file.rows.push(...leftover);
    else groups.push({ title: "File", rows: leftover });
  }

  return groups;
}

function normalizeForCompare(text: string): string {
  return text
    .replaceAll(/https?:\/\/\S+/gi, "")
    .replaceAll(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function isSameTitleAndContent(title: string, content: string): boolean {
  const a = normalizeForCompare(title);
  const b = normalizeForCompare(content);
  return a.length > 0 && a === b;
}
