import { Dialog } from "@pond/ui";
import { messages } from "@shared/i18n";
import { statusFeed } from "@/features/downloads/status-feed";
import { formatNumber } from "@/shared/lib/format";
import { openSettings } from "@/shared/lib/open-settings";
import { notify } from "@/shared/lib/toast";

const t = messages("saveMenu");

const SHARE_LINKS_SECTION = "share-links";

/** Opens a Share Link in the browser, which is how the person checks what visitors see. */
export function openShareLink(url: string): void {
  void window.pond.openExternal(url);
}

export async function copyShareLink(url: string): Promise<boolean> {
  const result = await window.pond.query("clipboard.writeText", { text: url });
  return result.ok;
}

/** The Folder or Smart Folder a Share Link is named after and kept for, if any. */
interface ShareLinkOwner {
  folderId?: string;
  savedViewId?: string;
}

/** A named Folder, Smart Folder, Group or Saved View the Share Link is made from. */
export interface ShareSubject {
  kind: "folder" | "smart_folder" | "group" | "saved_view";
  name: string;
}

const SUBJECT_DESCRIPTIONS = {
  folder: "shareLinkFolderDescription",
  smart_folder: "shareLinkSmartFolderDescription",
  group: "shareLinkGroupDescription",
  saved_view: "shareLinkSavedViewDescription",
} as const satisfies Record<ShareSubject["kind"], string>;

/** Names what visitors can open: the subject when there is one, otherwise the Saves by count. */
function shareDescription(count: number, subject: ShareSubject | undefined) {
  if (subject) {
    return t(SUBJECT_DESCRIPTIONS[subject.kind], { name: subject.name });
  }
  return count === 1
    ? t("shareLinkOneSaveDescription")
    : t("shareLinkSavesDescription", { count, number: formatNumber(count) });
}

/**
 * Publishes the Saves, or the Folder or Smart Folder they came from, as a Share Link. A target
 * that already has one is republished at the same address. Asks first: the page becomes public
 * to anyone with its link.
 */
export async function shareSaves(
  ids: ReadonlyArray<string>,
  options: ShareLinkOwner & { subject?: ShareSubject } = {},
): Promise<void> {
  if (ids.length === 0) return;
  const { host } = await window.pond.query("shareHost.get", {});
  if (!host) {
    notify({
      id: "share-link",
      title: t("shareHostMissingTitle"),
      description: t("shareHostMissingDescription"),
      action: {
        label: t("openSettingsLabel"),
        onClick: () => openSettings(SHARE_LINKS_SECTION),
      },
    });
    return;
  }
  Dialog.confirm({
    title: t("shareLinkConfirmTitle"),
    description: shareDescription(ids.length, options.subject),
    confirmLabel: t("shareLinkCreateLabel"),
    onConfirm: () => {
      void publish(ids, {
        folderId: options.folderId,
        savedViewId: options.savedViewId,
      });
    },
  });
}

async function publish(
  ids: ReadonlyArray<string>,
  owner: ShareLinkOwner,
): Promise<void> {
  const job = statusFeed.start(t("publishingShareLinkMessage"));
  const result = await window.pond.query("shareLinks.publish", {
    ids: [...ids],
    ...owner,
  });
  if (!result.ok) {
    if ("reason" in result) {
      statusFeed.dismiss(job);
      return;
    }
    statusFeed.fail(job, result.error);
    notify({
      id: "share-link",
      title: t("publishShareLinkFailedTitle"),
      description: result.error,
      action: {
        label: t("openSettingsLabel"),
        onClick: () => openSettings(SHARE_LINKS_SECTION),
      },
    });
    return;
  }
  const copied = await copyShareLink(result.url);
  const done = result.updated
    ? t("shareLinkUpdatedMessage")
    : t("shareLinkPublishedMessage");
  statusFeed.done(job, done);
  notify({
    id: "share-link",
    title: copied
      ? result.updated
        ? t("shareLinkUpdatedAndCopiedTitle")
        : t("shareLinkCopiedTitle")
      : done,
    description: result.url,
    action: { label: t("openLabel"), onClick: () => openShareLink(result.url) },
  });
}
