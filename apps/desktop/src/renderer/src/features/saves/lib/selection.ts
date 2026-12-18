import { messages } from "@shared/i18n";
import { isWebPageSave } from "@shared/web-page-save";
import { z } from "zod";
import { statusFeed } from "@/features/downloads/status-feed";
import { resolveFileIndex } from "@/features/saves/lib/actions";
import { ensureSaves } from "@/features/saves/lib/ensure-saves";
import {
  bulkMutation,
  purgeSaves,
  trashSaves,
  untrashSaves,
} from "@/features/saves/lib/mutate";
import {
  hasUploadableImage,
  REVERSE_SEARCH_ENGINES,
} from "@/features/saves/lib/reverse-image-search";
import { dropDepartedSaves } from "@/features/saves/lib/select";
import { sourceUrl } from "@/features/saves/lib/url-list";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { mergeUniqueTags, tagClipboard } from "@/features/tags";
import { formatNumber } from "@/shared/lib/format";
import { notify } from "@/shared/lib/toast";

const t = messages("saveMenu");

const OkSchema = z
  .object({ ok: z.boolean().catch(false) })
  .catch({ ok: false });

const RetryReplySchema = z
  .object({
    ok: z.boolean().catch(false),
    requeued: z.number().catch(0),
  })
  .catch({ ok: false, requeued: 0 });

const FilePathReplySchema = z
  .object({
    ok: z.boolean().catch(false),
    path: z.string().nullish().catch(null),
  })
  .catch({ ok: false, path: null });

const ExportReplySchema = z
  .object({
    ok: z.boolean().catch(false),
    exported: z.number().catch(0),
    count: z.number().catch(0),
    reason: z.string().nullish().catch(null),
    path: z.string().nullish().catch(null),
  })
  .catch({ ok: false, exported: 0, count: 0, reason: null, path: null });

const PublicUrlReplySchema = z
  .object({
    ok: z.boolean().catch(false),
    url: z.string().nullish().catch(null),
  })
  .catch({ ok: false, url: null });

/** The values a counted message takes: `count` picks the form, `number` shows it formatted. */
function counted(count: number) {
  return { count, number: formatNumber(count) };
}

export interface SelectionActionResult {
  ok: boolean;
  message: string;
}

async function resolve(ids: ReadonlyArray<string>): Promise<Array<Save>> {
  await ensureSaves(ids);
  const out: Array<Save> = [];
  for (const id of new Set(ids)) {
    const save = pool.get(id);
    if (!save) {
      throw new Error(
        "A selected Save is no longer available. Refresh the selection.",
      );
    }
    out.push(save);
  }
  return out;
}

async function writeClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    const result = OkSchema.parse(
      await window.pond.query("clipboard.writeText", { text }),
    );
    return result.ok;
  } catch {
    return false;
  }
}

export function failedIdsIn(ids: ReadonlyArray<string>): Array<string> {
  return ids.filter((id) => pool.get(id)?.status === "failed");
}

export async function retryFailedSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  if (ids.length === 0) return;
  const result = RetryReplySchema.parse(
    await window.pond.query("saves.retryFailed", { ids: [...ids] }),
  );
  if (!result.ok) {
    statusFeed.error(
      t("retryFailedItemsMessage"),
      t("retryFailedItemsFailedMessage"),
    );
  }
}

export async function trashSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await trashSaves([...ids]);
  dropDepartedSaves(new Set(ids));
}

export async function restoreSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await untrashSaves([...ids]);
  dropDepartedSaves(new Set(ids));
}

export async function deleteSelectionForever(
  ids: ReadonlyArray<string>,
): Promise<void> {
  if (ids.length === 0) return;
  await purgeSaves([...ids]);
  dropDepartedSaves(new Set(ids));
}

export async function addTagsToSelection(
  ids: ReadonlyArray<string>,
  tags: ReadonlyArray<string>,
): Promise<void> {
  const clean = tags.flatMap((t) => {
    const tag = t.trim();
    return tag ? [tag] : [];
  });
  if (clean.length === 0) {
    return;
  }
  await bulkMutation(ids, { kind: "tags", tags: clean });
}

export async function clearTagsForSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  if (ids.length === 0) return;
  await bulkMutation(ids, { kind: "tags", tags: [], mode: "replace" });
}

export async function copyIdsForSelection(
  ids: ReadonlyArray<string>,
): Promise<SelectionActionResult> {
  if (ids.length === 0) {
    return { ok: false, message: t("nothingSelectedMessage") };
  }
  const ok = await writeClipboard(ids.join("\n"));
  return ok
    ? { ok: true, message: t("idsCopiedMessage", counted(ids.length)) }
    : { ok: false, message: t("copyFailedMessage") };
}

export async function copyNamesForSelection(
  ids: ReadonlyArray<string>,
): Promise<SelectionActionResult> {
  const saves = await resolve(ids);
  const names = saves.map(
    (save) =>
      save.title?.trim() ||
      save.files[0]?.path.split(/[/\\]/).at(-1) ||
      save.id,
  );
  const ok = await writeClipboard(names.join("\n"));
  return ok
    ? { ok: true, message: t("namesCopiedMessage", counted(names.length)) }
    : { ok: false, message: t("copyFailedMessage") };
}

export async function copyUrlsForSelection(
  ids: ReadonlyArray<string>,
): Promise<SelectionActionResult> {
  const urls = (await resolve(ids))
    .map((s) => sourceUrl(s.url))
    .filter((u): u is string => u !== null);
  if (urls.length === 0) {
    return { ok: false, message: t("noLinksInSelectionMessage") };
  }
  const ok = await writeClipboard(urls.join("\n"));
  return ok
    ? { ok: true, message: t("linksCopiedMessage", counted(urls.length)) }
    : { ok: false, message: t("copyFailedMessage") };
}

export async function copyFilePathsForSelection(
  ids: ReadonlyArray<string>,
): Promise<SelectionActionResult> {
  const saves = (await resolve(ids)).filter(
    (save) => resolveFileIndex(save) !== null,
  );
  const replies = await Promise.all(
    saves.map(async (save) =>
      FilePathReplySchema.parse(
        await window.pond.query("saves.filePath", {
          id: save.id,
          fileIndex: resolveFileIndex(save) ?? 0,
        }),
      ),
    ),
  );
  const paths = replies.flatMap((result) =>
    result.ok && result.path ? [result.path] : [],
  );
  if (paths.length === 0) {
    return { ok: false, message: t("noFilesInSelectionMessage") };
  }
  const ok = await writeClipboard(paths.join("\n"));
  return ok
    ? {
        ok: true,
        message: t("filePathsCopiedMessage", counted(paths.length)),
      }
    : { ok: false, message: t("copyFailedMessage") };
}

export async function exportSelectionFiles(
  ids: ReadonlyArray<string>,
  options: { zip?: boolean; fromFolders?: boolean } = {},
): Promise<SelectionActionResult> {
  if (ids.length === 0) {
    return { ok: false, message: t("nothingSelectedMessage") };
  }
  const job = statusFeed.start(t("exportingFilesMessage"));
  const result = ExportReplySchema.parse(
    await window.pond.query("saves.exportFiles", {
      ids: [...ids],
      zip: options.zip,
      fromFolders: options.fromFolders,
    }),
  );
  if (!result.ok) {
    if (result.reason === "cancelled") {
      statusFeed.dismiss(job);
      return { ok: true, message: t("exportCanceledMessage") };
    }
    statusFeed.fail(job, t("exportFailedDescription"));
    return { ok: false, message: t("exportFailedMessage") };
  }
  const message = t("filesExportedMessage", counted(result.exported));
  statusFeed.done(job, message);
  const { path } = result;
  notify({
    id: "export-files",
    title: message,
    action: path
      ? {
          label: t("showInFinderLabel"),
          onClick: () =>
            void window.pond.query("transferJobs.reveal", { path }),
        }
      : undefined,
  });
  return { ok: true, message };
}

/** Writes a Share Page of the Saves, or of a Folder when `folderId` names the one they came from. */
export async function exportSelectionSharePage(
  ids: ReadonlyArray<string>,
  options: { folderId?: string; savedViewId?: string } = {},
): Promise<SelectionActionResult> {
  if (ids.length === 0) {
    return { ok: false, message: t("nothingSelectedMessage") };
  }
  const job = statusFeed.start(t("exportingSharePageMessage"));
  const result = await window.pond.query("saves.exportSharePage", {
    ids: [...ids],
    folderId: options.folderId,
    savedViewId: options.savedViewId,
  });
  if (!result.ok) {
    if ("reason" in result && result.reason === "cancelled") {
      statusFeed.dismiss(job);
      return { ok: true, message: t("exportCanceledMessage") };
    }
    const message =
      "error" in result && result.error
        ? result.error
        : t("exportSharePageFailedMessage");
    statusFeed.fail(job, message);
    notify({ id: "export-share-page", title: message });
    return { ok: false, message };
  }
  const message = t("sharePageExportedMessage", counted(result.exported));
  statusFeed.done(job, message);
  notify({
    id: "export-share-page",
    title: message,
    action: {
      label: t("showInFinderLabel"),
      onClick: () =>
        void window.pond.query("transferJobs.reveal", { path: result.path }),
    },
  });
  return { ok: true, message };
}

export async function exportSelectionCsv(
  ids: ReadonlyArray<string>,
): Promise<SelectionActionResult> {
  if (ids.length === 0) {
    return { ok: false, message: t("nothingSelectedMessage") };
  }
  const job = statusFeed.start(t("exportingCsvMessage"));
  const result = ExportReplySchema.parse(
    await window.pond.query("saves.exportCsv", { ids: [...ids] }),
  );
  if (!result.ok) {
    if (result.reason === "cancelled") {
      statusFeed.dismiss(job);
      return { ok: true, message: t("exportCanceledMessage") };
    }
    statusFeed.fail(job, t("exportFailedDescription"));
    return { ok: false, message: t("exportFailedMessage") };
  }
  const message = t("csvExportedMessage", counted(result.count));
  statusFeed.done(job, message);
  return { ok: true, message };
}

export async function copyFilesForSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  const files: Array<{ id: string; fileIndex: number }> = [];
  for (const save of await resolve(ids)) {
    const fileIndex = resolveFileIndex(save);
    if (fileIndex === null) {
      continue;
    }
    files.push({ id: save.id, fileIndex });
  }
  if (files.length === 0) return;
  const result = OkSchema.parse(
    await window.pond.query("saves.copyFiles", { files }),
  );
  if (!result.ok) return;
  notify({
    id: "copy-media",
    title: t("filesCopiedToClipboardMessage", { count: files.length }),
  });
}

export async function copyTagsForSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  let tags: Array<string> = [];
  for (const save of await resolve(ids)) {
    tags = mergeUniqueTags(tags, save.tags);
  }
  if (tags.length === 0) return;
  tagClipboard.set(tags);
  notify({ id: "copy-tags", title: t("tagsCopiedMessage") });
}

export async function pasteTagsForSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  const buf = tagClipboard.get();
  if (buf.length === 0) return;
  await addTagsToSelection(ids, buf);
}

export async function openDefaultAppForSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  let attempted = 0;
  let failed = 0;
  for (const save of await resolve(ids)) {
    const fileIndex = resolveFileIndex(save);
    if (fileIndex === null) {
      continue;
    }
    attempted += 1;
    const result = OkSchema.parse(
      await window.pond.openSaveFile(save.id, fileIndex),
    );
    if (!result.ok) failed += 1;
  }
  if (attempted === 0 || failed === 0) return;
  statusFeed.error(
    t("openStatusLabel"),
    failed === attempted
      ? t("openAllFilesFailedMessage")
      : t("openSomeFilesFailedMessage"),
  );
}

export async function revealFilesForSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  let attempted = 0;
  let failed = 0;
  for (const save of await resolve(ids)) {
    const fileIndex = resolveFileIndex(save);
    if (fileIndex === null) {
      continue;
    }
    attempted += 1;
    const result = OkSchema.parse(
      await window.pond.revealSave(save.id, fileIndex),
    );
    if (!result.ok) failed += 1;
  }
  if (attempted === 0 || failed === 0) return;
  statusFeed.error(
    t("revealStatusLabel"),
    failed === attempted
      ? t("revealAllFilesFailedMessage")
      : t("revealSomeFilesFailedMessage"),
  );
}

export async function openInBrowserForSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  for (const save of await resolve(ids)) {
    const url = save.url;
    if (!url) continue;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        await window.pond.openExternal(parsed.toString());
      }
    } catch {
      /** A malformed Save URL or a refused open skips to the next Save. */
    }
  }
}

export async function reverseImageSearchForSelection(
  ids: ReadonlyArray<string>,
  engineKey: string,
): Promise<void> {
  const engine = REVERSE_SEARCH_ENGINES.find((e) => e.key === engineKey);
  if (!engine) return;
  if ("usesImageUrl" in engine && !engine.usesImageUrl) {
    if (!(await resolve(ids)).some(hasUploadableImage)) {
      statusFeed.error(
        t("reverseImageSearchLabel"),
        t("reverseSearchNoImagesMessage"),
      );
      return;
    }
    await window.pond.openExternal(engine.url(""));
    return;
  }
  let opened = 0;
  for (const save of await resolve(ids)) {
    const result = PublicUrlReplySchema.parse(
      await window.pond.query("saves.publicImageUrl", { id: save.id }),
    );
    if (!result.ok || !result.url) continue;
    await window.pond.openExternal(engine.url(encodeURIComponent(result.url)));
    opened += 1;
  }
  if (opened === 0) {
    statusFeed.error(
      t("reverseImageSearchLabel"),
      t("reverseSearchNoPublicUrlsMessage"),
    );
  }
}

export async function refreshDetailsForSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  for (const save of await resolve(ids)) {
    if (!save.url) continue;
    await window.pond.refreshSave(save.id);
  }
}

export async function archiveSitesForSelection(
  ids: ReadonlyArray<string>,
): Promise<void> {
  for (const save of await resolve(ids)) {
    if (!save.url || !isWebPageSave(save) || save.deletedAt) continue;
    await window.pond.archiveSite(save.id);
  }
}
