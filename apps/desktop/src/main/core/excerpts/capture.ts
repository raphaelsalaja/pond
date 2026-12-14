import type { Save } from "@pond/schema/db";
import {
  blocksMarkdown,
  normalizeText,
  readerDocument,
  readerText,
} from "@shared/excerpt-text";
import { libraryFilename } from "@shared/file-format";
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import type {
  ExcerptCreateInput,
  ExcerptResult,
  ExcerptView,
} from "../../../shared/excerpt-contracts";
import { isLockedNote } from "../../../shared/locked-note";
import { getDb } from "../../db";
import { sha256Hex } from "../../lib/sha256";
import { readAssets } from "../note-extract";
import type { SourceAsset } from "../note-extract";
import { readNote } from "../note-file";
import { readSave } from "../pipeline/workers/apply";
import { activeExcerptWriter } from "./active-excerpts";
import { captureText } from "./anchor";
import { repinComments } from "./comments";
import { getExcerpt } from "./excerpt-index";
import { viewExcerpts } from "./excerpt-views";
import type { ExcerptBackup, ExcerptFile } from "./excerpt-writer";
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
function snapshotFiles(assets: ReadonlyArray<SourceAsset>): SnapshotFiles {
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

/** A snapshot ready to write: its Markdown, linking its own copies of the files it shows. */
interface PreparedSnapshot {
  body: string;
  files: Array<ExcerptFile>;
}

/**
 * Copies the files these blocks link to and points the links at the copies.
 * `markdown` holds a token where each link's address goes, as Extract sends it.
 */
async function prepareSnapshot(
  source: Save,
  input: Pick<ExcerptCreateInput, "markdown" | "assets">,
  id: string,
): Promise<PreparedSnapshot | { error: string }> {
  const assets = await readAssets(
    source,
    input.assets.map((asset) => asset.path),
  );
  if ("error" in assets) {
    return {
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
      error: "An Excerpt finds its passage by its words. Include some text.",
    };
  }
  return { body, files };
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * The Note-relative files this Markdown links to, each swapped for a token,
 * the way the editor sends blocks for Extract and Make Excerpt.
 */
export function tokenizeNoteLinks(
  markdown: string,
): Pick<ExcerptCreateInput, "markdown" | "assets"> {
  const tree = fromMarkdown(markdown, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const found: Array<{ start: number; end: number; href: string }> = [];
  const walk = (node: Nodes): void => {
    if (node.type === "image" || node.type === "link") {
      const href = node.url;
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (
        href &&
        !SCHEME.test(href) &&
        !href.startsWith("#") &&
        start !== undefined &&
        end !== undefined
      ) {
        const at = markdown.slice(start, end).lastIndexOf(href);
        if (at >= 0) {
          found.push({
            start: start + at,
            end: start + at + href.length,
            href,
          });
        }
      }
    }
    if ("children" in node) for (const child of node.children) walk(child);
  };
  walk(tree);
  const nonce = Math.random().toString(36).slice(2, 10);
  const assets: ExcerptCreateInput["assets"] = [];
  let out = markdown;
  for (const [index, link] of found.toReversed().entries()) {
    let path: string;
    try {
      path = decodeURI(link.href.replace(/^\.\//, ""));
    } catch {
      continue;
    }
    const token = `pond-extract-${nonce}-${index}`;
    assets.push({ token, href: link.href, path });
    out = out.slice(0, link.start) + token + out.slice(link.end);
  }
  return { markdown: out, assets };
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
  if (isLockedNote(source)) {
    return { ok: false, error: "Locked Notes can't have Excerpts." };
  }
  const note = await readNote(input.sourceId);
  if (!note) {
    return { ok: false, error: "This Note is no longer in the Library." };
  }
  const prepared = await prepareSnapshot(source, input, id);
  if ("error" in prepared) return { ok: false, error: prepared.error };
  const capture = captureText(note.markdown, prepared.body, input.hint);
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
      body: prepared.body,
    },
    prepared.files,
    id,
  );
  if (!written.ok) return written;
  const [view] = await viewExcerpts([written.excerpt]);
  return view
    ? { ok: true, excerpt: view }
    : { ok: false, error: "Pond made the Excerpt but couldn't read it back." };
}

/**
 * Takes the passage as it reads in its source now: its blocks' Markdown and
 * the files they show. Only for an Excerpt whose passage changed. `previous`
 * is the Excerpt as it was, for Undo.
 */
export async function refreshTextExcerpt(
  id: string,
): Promise<
  | { ok: true; excerpt: ExcerptView; previous: ExcerptBackup }
  | { ok: false; error: string }
> {
  const db = await getDb();
  const current = getExcerpt(db.$raw, id);
  if (!current) return { ok: false, error: "That Excerpt is gone." };
  const [view] = await viewExcerpts([current]);
  if (!view || current.kind !== "text") {
    return { ok: false, error: "This Excerpt can't be updated." };
  }
  if (view.state !== "changed" || !view.match) {
    return {
      ok: false,
      error:
        view.state === "intact"
          ? "This Excerpt already matches its source."
          : view.state === "locked"
            ? "Its source is locked. Remove the lock to update it."
            : "Its source doesn't have this passage now.",
    };
  }
  const source = await readSave(current.source);
  const note = source ? await readNote(current.source) : null;
  if (!source || !note) {
    return { ok: false, error: "Its source is no longer in the Library." };
  }
  const markdown = blocksMarkdown(
    note.markdown,
    readerDocument(note.markdown),
    view.match.start,
    view.match.end,
  );
  if (!markdown) {
    return { ok: false, error: "Its source doesn't have this passage now." };
  }
  const prepared = await prepareSnapshot(
    source,
    tokenizeNoteLinks(markdown),
    id,
  );
  if ("error" in prepared) return { ok: false, error: prepared.error };
  const capture = captureText(note.markdown, prepared.body, view.match.hint);
  if (!capture) {
    return { ok: false, error: "Its source doesn't have this passage now." };
  }
  const writer = await activeExcerptWriter();
  const written = await writer.update(
    writer.libraryId,
    id,
    (excerpt) =>
      excerpt.kind === "text"
        ? {
            ...excerpt,
            body: prepared.body,
            comments: repinComments(excerpt.comments, prepared.body),
            selector: capture,
            sourceSha256: note.revision,
            sourceTitle: source.title?.trim() || excerpt.sourceTitle,
          }
        : { error: "This Excerpt can't be updated." },
    prepared.files,
  );
  if (!written.ok) return written;
  const [next] = await viewExcerpts([written.excerpt]);
  return next
    ? { ok: true, excerpt: next, previous: written.previous }
    : {
        ok: false,
        error: "Pond updated the Excerpt but couldn't read it back.",
      };
}
