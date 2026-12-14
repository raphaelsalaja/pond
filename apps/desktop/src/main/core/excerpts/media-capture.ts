import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { SaveFile } from "@pond/schema/db";
import type {
  ExcerptMediaInput,
  ExcerptResult,
  ExcerptTarget,
} from "../../../shared/excerpt-contracts";
import { isAuxiliaryKind } from "../../../shared/save-file-names";
import { cropImage } from "../../lib/crop-image";
import { extractFrameAt } from "../../lib/ffmpeg-frame";
import { readSave } from "../pipeline/workers/apply";
import { formatTimestamp, parseCaptions } from "../refresh/captions-transcript";
import { activeExcerptWriter } from "./active-excerpts";
import { viewExcerpts } from "./excerpt-views";
import type { ExcerptFile } from "./excerpt-writer";
import { excerptFilesDir } from "./format";
import { sourceFilePath } from "./source-file";

/** What kind of file a Save holds, by its type or its extension. */
type AssetKind = "pdf" | "image" | "video" | "audio" | "other";

const EXTENSIONS = new Map<string, AssetKind>(
  Object.entries({
    ".pdf": "pdf",
    ".png": "image",
    ".jpg": "image",
    ".jpeg": "image",
    ".gif": "image",
    ".webp": "image",
    ".heic": "image",
    ".avif": "image",
    ".tif": "image",
    ".tiff": "image",
    ".mp4": "video",
    ".mov": "video",
    ".m4v": "video",
    ".webm": "video",
    ".mkv": "video",
    ".mp3": "audio",
    ".m4a": "audio",
    ".wav": "audio",
    ".aac": "audio",
    ".flac": "audio",
    ".ogg": "audio",
    ".opus": "audio",
  } satisfies Record<string, AssetKind>),
);

export function assetKind(
  file: Pick<SaveFile, "path" | "mimeType">,
): AssetKind {
  const mime = file.mimeType ?? "";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return EXTENSIONS.get(extname(file.path).toLowerCase()) ?? "other";
}

const NEEDS: Record<ExcerptMediaInput["kind"], ReadonlyArray<AssetKind>> = {
  "pdf-text": ["pdf"],
  "pdf-region": ["pdf"],
  "image-region": ["image"],
  "time-span": ["video", "audio"],
};

/** Markdown would read `*`, `#` and the like in kept text as formatting. */
export function escapeMarkdown(text: string): string {
  return text
    .replaceAll(/([\\`*_{}[\]<>#|~])/g, String.raw`\$1`)
    .replaceAll(/^(\s*)([-+])(\s)/gm, String.raw`$1\$2$3`)
    .replaceAll(/^(\s*\d+)\.(\s)/gm, String.raw`$1\.$2`);
}

function paragraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((part) => escapeMarkdown(part.replaceAll(/\s+/g, " ").trim()))
    .filter(Boolean)
    .join("\n\n");
}

function picture(id: string, name: string, alt: string): string {
  return `![${escapeMarkdown(alt)}](${excerptFilesDir(id)}/${name})`;
}

const SUBTITLES = /\.(?:vtt|srt)$/i;
const TRANSCRIPT_PARAGRAPH = /^(\d+(?::\d{1,2}){1,2})\s+(.*)$/s;

function stampSeconds(stamp: string): number {
  return stamp.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

/**
 * What is said between `start` and `end`: from the Save's subtitles when it
 * has them, else from its transcript's timestamped paragraphs.
 */
export async function spokenBetween(
  id: string,
  files: ReadonlyArray<SaveFile>,
  transcript: string | null,
  start: number,
  end: number,
): Promise<string> {
  const subtitles = files.find((file) => SUBTITLES.test(file.path));
  const path = subtitles ? sourceFilePath(id, subtitles.path) : null;
  if (path) {
    const cues = parseCaptions(await readFile(path, "utf8").catch(() => ""));
    const said = cues
      .filter((cue) => cue.end > start && cue.start < end)
      .map((cue) => cue.text);
    if (said.length) return said.join(" ");
  }
  if (!transcript) return "";
  const parts = transcript
    .split(/\n{2,}/)
    .map((part) => TRANSCRIPT_PARAGRAPH.exec(part.trim()))
    .flatMap((match) =>
      match?.[1] && match[2]
        ? [{ at: stampSeconds(match[1]), text: match[2] }]
        : [],
    );
  return parts
    .filter((part, index) => {
      const next = parts[index + 1]?.at ?? Number.POSITIVE_INFINITY;
      return next > start && part.at < end;
    })
    .map((part) => part.text.replaceAll(/\s+/g, " ").trim())
    .join(" ");
}

interface Snapshot {
  target: ExcerptTarget;
  body: string;
  files: Array<ExcerptFile>;
}

async function snapshot(
  input: ExcerptMediaInput,
  id: string,
  path: string,
  source: {
    id: string;
    files: ReadonlyArray<SaveFile>;
    transcript: string | null;
  },
  kind: AssetKind,
): Promise<Snapshot | { error: string }> {
  switch (input.kind) {
    case "pdf-text": {
      const body = paragraphs(input.quote.exact);
      if (!body) return { error: "Select some text on the page first." };
      return {
        target: {
          kind: "pdf-text",
          selector: {
            page: input.page,
            quote: input.quote,
            position: input.position,
          },
        },
        body,
        files: [],
      };
    }
    case "pdf-region": {
      const name = `01-page-${input.page}.png`;
      const text = paragraphs(input.text);
      return {
        target: {
          kind: "pdf-region",
          selector: { page: input.page, rect: input.rect },
        },
        body: [picture(id, name, `Page ${input.page}`), text]
          .filter(Boolean)
          .join("\n\n"),
        files: [{ name, bytes: input.png }],
      };
    }
    case "image-region": {
      const bytes = await cropImage(path, input.rect, input.frameIndex).catch(
        () => null,
      );
      if (!bytes) return { error: "Couldn't crop this image. Try again." };
      const name = "01-region.png";
      return {
        target: {
          kind: "image-region",
          selector: { rect: input.rect, frameIndex: input.frameIndex },
        },
        body: picture(id, name, "Region"),
        files: [{ name, bytes }],
      };
    }
    case "time-span": {
      const said = await spokenBetween(
        source.id,
        source.files,
        source.transcript,
        input.start,
        input.end,
      );
      const files: Array<ExcerptFile> = [];
      const parts: Array<string> = [];
      if (kind === "video") {
        const frame = await extractFrameAt(path, input.start).catch(() => null);
        if (frame) {
          const name = "01-frame.jpg";
          try {
            files.push({ name, bytes: await readFile(frame.path) });
            parts.push(picture(id, name, formatTimestamp(input.start)));
          } finally {
            await frame.cleanup();
          }
        }
      }
      if (said) parts.push(escapeMarkdown(said));
      return {
        target: {
          kind: "time-span",
          selector: { start: input.start, end: input.end },
        },
        body: parts.join("\n\n"),
        files,
      };
    }
  }
}

/**
 * Keeps a passage of a PDF, a region of an image, or a stretch of a video or
 * audio file: what it shows or says, copied into the Excerpt, and where it
 * is in the file, so it opens there.
 */
export async function createMediaExcerpt(
  input: ExcerptMediaInput,
  id: string,
): Promise<ExcerptResult> {
  const source = await readSave(input.sourceId);
  if (!source || source.deletedAt) {
    return { ok: false, error: "This Save is no longer in the Library." };
  }
  const file = (source.files ?? []).find((item) => item.path === input.asset);
  const path = file ? sourceFilePath(source.id, file.path) : null;
  if (!file || !path || isAuxiliaryKind(file.kind)) {
    return { ok: false, error: "That file is no longer in this Save." };
  }
  const kind = assetKind(file);
  if (!NEEDS[input.kind].includes(kind)) {
    return { ok: false, error: "This file can't hold that kind of Excerpt." };
  }
  const made = await snapshot(
    input,
    id,
    path,
    {
      id: source.id,
      files: source.files ?? [],
      transcript: source.transcript ?? null,
    },
    kind,
  );
  if ("error" in made) return { ok: false, error: made.error };
  const writer = await activeExcerptWriter();
  const written = await writer.create(
    writer.libraryId,
    {
      ...made.target,
      source: source.id,
      asset: file.path,
      sourceTitle: source.title?.trim() ?? "",
      sourceSha256: file.sha256 || null,
      actor: "user",
      comments: [],
      body: made.body,
    },
    made.files,
    id,
  );
  if (!written.ok) return written;
  const [view] = await viewExcerpts([written.excerpt]);
  return view
    ? { ok: true, excerpt: view }
    : { ok: false, error: "Pond made the Excerpt but couldn't read it back." };
}
