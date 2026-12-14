import { normalizeText, readerText } from "@shared/excerpt-text";
import { libraryFilename } from "@shared/file-format";
import type {
  ExcerptCreateInput,
  ExcerptResult,
} from "../../../shared/excerpt-contracts";
import { sha256Hex } from "../../lib/sha256";
import { readAssets } from "../note-extract";
import type { SourceAsset } from "../note-extract";
import { readNote } from "../note-file";
import { readSave } from "../pipeline/workers/apply";
import { activeExcerptWriter } from "./active-excerpts";
import { captureText } from "./anchor";
import { viewExcerpts } from "./excerpt-views";
import type { ExcerptFile } from "./excerpt-writer";
import { excerptFilesDir } from "./format";

/** A plain file name for a copied image: its position, then its own name in safe letters. */
function snapshotFileName(index: number, path: string): string {
  const name = libraryFilename(path)
    .normalize("NFKD")
    .replaceAll(/[^A-Za-z0-9._-]+/g, "-")
    .replaceAll(/^[-.]+|-+$/g, "")
    .slice(0, 80);
  return `${String(index + 1).padStart(2, "0")}-${name || "file"}`;
}

/** The files a snapshot carries, and the name each source path has among them. */
export interface SnapshotFiles {
  files: Array<ExcerptFile>;
  names: Map<string, string>;
}

/** Copies each linked file once, by its bytes, and says what name it has in the snapshot. */
export function snapshotFiles(
  assets: ReadonlyArray<SourceAsset>,
): SnapshotFiles {
  const files: Array<ExcerptFile> = [];
  const names = new Map<string, string>();
  const bySha = new Map<string, string>();
  for (const asset of assets) {
    const sha = sha256Hex(asset.bytes);
    const known = bySha.get(sha);
    if (known) {
      names.set(asset.path, known);
      continue;
    }
    const name = snapshotFileName(files.length, asset.path);
    files.push({ name, bytes: asset.bytes });
    bySha.set(sha, name);
    names.set(asset.path, name);
  }
  return { files, names };
}

/**
 * Makes an Excerpt of blocks from a Note. The Note's file was just written by
 * the editor, so the snapshot's words are found in it; if they aren't, the
 * write didn't land and nothing is made. The source is only read.
 */
export async function createTextExcerpt(
  input: ExcerptCreateInput,
  id: string,
): Promise<ExcerptResult> {
  const source = await readSave(input.sourceId);
  if (!source || source.deletedAt) {
    return { ok: false, error: "This Note is no longer in the Library." };
  }
  const note = await readNote(input.sourceId);
  if (!note) {
    return { ok: false, error: "This Note is no longer in the Library." };
  }
  const assets = await readAssets(
    source,
    input.assets.map((asset) => asset.path),
  );
  if ("error" in assets) {
    return {
      ok: false,
      error: assets.error.replace("Nothing was moved.", "No Excerpt was made."),
    };
  }
  const { files, names } = snapshotFiles(assets);
  let body = input.markdown;
  for (const asset of input.assets) {
    const name = names.get(asset.path);
    const href = name
      ? `${excerptFilesDir(id)}/${encodeURIComponent(name)}`
      : asset.href;
    body = body.replaceAll(asset.token, href);
  }
  if (!normalizeText(readerText(body))) {
    return {
      ok: false,
      error: "An Excerpt finds its passage by its words. Include some text.",
    };
  }
  const capture = captureText(note.markdown, body, input.hint);
  if (!capture) {
    return {
      ok: false,
      error: "Couldn't find these blocks in the saved Note. Try again.",
    };
  }
  const writer = await activeExcerptWriter();
  const written = await writer.create(
    writer.libraryId,
    {
      kind: "text",
      source: source.id,
      asset: note.path ?? "note.md",
      sourceTitle: source.title?.trim() ?? "",
      sourceSha256: note.revision,
      actor: "user",
      comments: [],
      selector: capture,
      body,
    },
    files,
    id,
  );
  if (!written.ok) return written;
  const [view] = await viewExcerpts([written.excerpt]);
  return view
    ? { ok: true, excerpt: view }
    : { ok: false, error: "Pond made the Excerpt but couldn't read it back." };
}
