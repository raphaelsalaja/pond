import type { SaveFile, Source } from "@pond/schema/db";
import type { Capture, RawJson } from "@pond/schema/raw";
import { isLockedNote } from "@shared/locked-note";
import { profileCardFromSave } from "@shared/profile-card";
import {
  isAuxiliaryKind,
  isOriginalImageKind,
  rendersPostCard,
  TEXT_THUMBNAIL_FILE,
  THUMBNAIL_DARK_FILE,
  THUMBNAIL_DARK_KIND,
  THUMBNAIL_KIND,
} from "@shared/save-file-names";
import { searchCardFromSave } from "@shared/search-card";
import {
  coverVersionFor,
  textBodyFromFields,
  textCoverVersionFromRawJson,
} from "@shared/text-card";
import log from "electron-log/main.js";
import { persistSave } from "../../persist-save";
import {
  renderProfileCardPng,
  renderSearchCardPng,
  renderTextCardPng,
} from "../../render-card";
import type { RenderedCard } from "../../render-card";
import { readSave } from "./apply";
import { inlineAvatarForCard } from "./inline-card-avatars";

/** The fields a text cover needs; the full save row satisfies it. */
export interface TextCoverSave {
  id: string;
  source: Source;
  sourceId: string | null;
  url: string;
  title: string | null;
  description: string | null;
  mediaType: string | null;
  files: ReadonlyArray<SaveFile> | null;
  rawJson: RawJson | null;
}

export interface RenderTextCoverRuntime {
  readSave: (saveId: string) => Promise<TextCoverSave | null>;
  persistSave: typeof persistSave;
  renderCard: typeof renderTextCardPng;
  renderSearchCard: typeof renderSearchCardPng;
  renderProfileCard: typeof renderProfileCardPng;
  inlineAvatar: typeof inlineAvatarForCard;
}

const defaultRuntime: RenderTextCoverRuntime = {
  readSave,
  persistSave,
  renderCard: renderTextCardPng,
  renderSearchCard: renderSearchCardPng,
  renderProfileCard: renderProfileCardPng,
  inlineAvatar: inlineAvatarForCard,
};

function needsTextCover(save: TextCoverSave, imageFallback = false): boolean {
  const search = searchCardFromSave(save) !== null;
  const profile = profileCardFromSave(save) !== null;
  const generated = search || profile;
  const hasProse =
    generated || Boolean(save.description?.trim()) || save.mediaType === "text";
  if (!hasProse) return false;
  if (!generated && !textBodyFromFields(save.description, save.title)) {
    return false;
  }
  if (profile) return true;
  const files = save.files ?? [];
  /*
   * An image save waits for its file. The generated GitHub card can miss
   * without failing ingest, and then this cover is the thumbnail.
   */
  if (
    save.mediaType === "video" ||
    (save.mediaType === "image" && !imageFallback)
  ) {
    return false;
  }
  return !files.some((f) => {
    if (isAuxiliaryKind(f.kind)) return false;
    return (
      isOriginalImageKind(f.kind) ||
      f.kind === "video" ||
      f.kind === "poster" ||
      f.mimeType?.startsWith("image/") === true ||
      f.mimeType?.startsWith("video/") === true
    );
  });
}

async function writeCover(
  runtime: RenderTextCoverRuntime,
  saveId: string,
  kind: SaveFile["kind"],
  filename: string,
  card: RenderedCard,
): Promise<void> {
  await runtime.persistSave(
    saveId,
    {},
    {
      actorReason: `pipeline:render-text-cover:${kind}`,
      replaceFilesWithKind: kind,
      newFiles: [
        {
          kind,
          filename,
          bytes: card.bytes,
          mimeType: "image/png",
          width: card.width,
          height: card.height,
        },
      ],
    },
  );
}

function stubCapture(save: TextCoverSave): Capture {
  return {
    id: save.sourceId || save.id,
    source: save.source,
    url: save.url,
    media: [],
  };
}

async function stampVersion(
  runtime: RenderTextCoverRuntime,
  save: TextCoverSave,
): Promise<void> {
  const base = save.rawJson;
  const capture = base?.capture ?? stubCapture(save);
  const rawJson: RawJson = {
    capture: { ...capture, extras: { ...capture.extras } },
    extractorId: base?.extractorId ?? "text-cover",
    extractedAt: base?.extractedAt ?? new Date().toISOString(),
    renderTextCoverVersion: coverVersionFor(base),
  };
  if (base?.ytdlp) rawJson.ytdlp = base.ytdlp;
  await runtime.persistSave(
    save.id,
    { rawJson },
    { actorReason: "pipeline:render-text-cover:stamp" },
  );
}

const inFlight = new Map<string, Promise<number>>();
/** Bumped when a Save's text stops being coverable as it was read, so a render already under way drops its cover. */
const generations = new Map<string, number>();

function generationOf(saveId: string): number {
  return generations.get(saveId) ?? 0;
}

export function runRenderTextCover(
  saveId: string,
  opts: { force?: boolean; imageFallback?: boolean } = {},
  runtime: RenderTextCoverRuntime = defaultRuntime,
): Promise<number> {
  /** The pipeline task and the library card both ask for a cover; one render must serve both. */
  const pending = inFlight.get(saveId);
  if (pending) return pending;
  const run: Promise<number> = renderTextCover(
    saveId,
    opts,
    runtime,
    generationOf(saveId),
  ).finally(() => {
    if (inFlight.get(saveId) === run) inFlight.delete(saveId);
  });
  inFlight.set(saveId, run);
  return run;
}

/**
 * Throws away any cover render already under way for a Save, and waits for
 * it to stop. Locking a Note calls this: a render that read the text before
 * the lock must never write a cover after it.
 */
export async function discardTextCover(saveId: string): Promise<void> {
  generations.set(saveId, generationOf(saveId) + 1);
  const pending = inFlight.get(saveId);
  inFlight.delete(saveId);
  await pending?.catch(() => 0);
}

async function renderTextCover(
  saveId: string,
  opts: { force?: boolean; imageFallback?: boolean },
  runtime: RenderTextCoverRuntime,
  generation: number,
): Promise<number> {
  const read = await runtime.readSave(saveId);
  if (!read) return 0;
  /** A locked Note's cover comes from its title alone, whatever the row still says. */
  const save = isLockedNote(read) ? { ...read, description: null } : read;
  const profile = profileCardFromSave(save);
  if (rendersPostCard(save.source) && !profile) return 0;
  if (!needsTextCover(save, opts.imageFallback === true)) return 0;

  if (
    !opts.force &&
    textCoverVersionFromRawJson(save.rawJson) >= coverVersionFor(save.rawJson)
  ) {
    const hasBoth =
      (save.files ?? []).some((f) => f.kind === THUMBNAIL_KIND) &&
      (save.files ?? []).some((f) => f.kind === THUMBNAIL_DARK_KIND);
    if (hasBoth) {
      log.debug(
        "[pond pipeline:render-text-cover] up to date, skipping",
        saveId,
      );
      return 0;
    }
  }

  const search = searchCardFromSave(save);
  const body = textBodyFromFields(save.description, save.title);
  /** Remote avatar URLs expire and the hidden window may render offline, so the card carries the image inline; when inlining fails the monogram stands in rather than a broken image baked into the PNG. */
  const inlinedProfile =
    profile?.avatarUrl && runtime.inlineAvatar
      ? {
          ...profile,
          avatarUrl:
            (await runtime.inlineAvatar(save, profile.avatarUrl)) ?? undefined,
        }
      : profile;
  const render = (scheme: "light" | "dark") =>
    inlinedProfile
      ? runtime.renderProfileCard(inlinedProfile, scheme)
      : search
        ? runtime.renderSearchCard(search, scheme)
        : runtime.renderCard(body, scheme, {
            markdown:
              save.source === "local" &&
              save.mediaType?.toLowerCase() === "text",
          });
  const light = await render("light");
  if (!light) return 0;
  const dark = await render("dark");
  if (!dark) return 0;
  if (generationOf(saveId) !== generation) {
    log.debug("[pond pipeline:render-text-cover] discarded", saveId);
    return 0;
  }

  await writeCover(runtime, saveId, THUMBNAIL_KIND, TEXT_THUMBNAIL_FILE, light);
  await writeCover(
    runtime,
    saveId,
    THUMBNAIL_DARK_KIND,
    THUMBNAIL_DARK_FILE,
    dark,
  );
  await stampVersion(runtime, save);

  log.info("[pond pipeline:render-text-cover] done", { saveId });
  return 2;
}
