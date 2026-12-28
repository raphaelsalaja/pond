import {
  IconCopy,
  IconCopyId,
  IconFolderOpen,
  IconFolderPen,
  IconFolderXmark,
  IconGrid,
  IconLink2,
  IconMediaPause,
  IconMediaPlay,
  IconOpenInNewWindow,
  IconTrash,
  IconUser,
} from "@pond/icons";
import { Dialog } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { viewAccountItems } from "@/features/library";
import { remoteFolderProblemMessage } from "@/features/sources/hooks/use-watched-folder";
import type { WatchedFolderStatus } from "@/features/sources/hooks/use-watched-folder";
import type { SourceActionSections } from "@/features/sources/lib/source-menu";
import { pickWatchedFolder } from "@/features/sources/lib/watched-folder";
import { formatNumber } from "@/shared/lib/format";
import { REVEAL_LABEL } from "@/shared/lib/platform";
import { notify } from "@/shared/lib/toast";

const t = messages("sources");

interface FolderMenuTarget {
  id: string;
  name: string;
  path: string;
  imported: number;
  watching: boolean;
  mode: "copy" | "move";
  /** Set for a folder added from a link, whose `path` is that link. */
  remote?: NonNullable<WatchedFolderStatus["remote"]>["kind"] | undefined;
  problem?: WatchedFolderStatus["problem"];
}

/** Opens the folder in the Finder, or its link in the browser. */
async function revealFolder(target: FolderMenuTarget): Promise<void> {
  const result = await window.pond.query("autoImport.reveal", {
    id: target.id,
  });
  if (result.ok) return;
  notify({
    id: "folder-reveal",
    title: target.remote
      ? t("linkOpenFailedMessage", { name: target.name })
      : t("folderRevealFailedMessage", { name: target.name }),
  });
}

async function signInAgain(onChanged: () => void): Promise<void> {
  const result = await window.pond.query("autoImport.signIn", {});
  if (!result.ok) {
    notify({
      id: "folder-sign-in",
      title:
        result.reason === "unavailable"
          ? t("folderLinkUnavailableMessage")
          : t("folderLinkSignInMessage"),
    });
  }
  onChanged();
}

function copyLink(target: FolderMenuTarget): void {
  void copyText(target.path, "source-copy-link", t("linkCopiedMessage"));
}

async function copyText(
  text: string,
  id: string,
  successTitle: string,
): Promise<void> {
  const result = await window.pond.query("clipboard.writeText", { text });
  notify({
    id,
    title: result.ok ? successTitle : t("copyFailedMessage"),
  });
}

async function setWatching(
  target: FolderMenuTarget,
  enabled: boolean,
  onChanged: () => void,
): Promise<void> {
  await window.pond.query("autoImport.set", { id: target.id, enabled });
  onChanged();
}

function setDeleteAfterImport(
  target: FolderMenuTarget,
  enabled: boolean,
  onChanged: () => void,
): void {
  const apply = async () => {
    await window.pond.query("autoImport.set", {
      id: target.id,
      mode: enabled ? "move" : "copy",
    });
    onChanged();
  };
  if (!enabled) {
    void apply();
    return;
  }
  Dialog.confirm({
    title: t("deleteAfterImportTitle"),
    description: t("deleteAfterImportConfirmDescription", {
      name: target.name,
    }),
    confirmLabel: t("turnOnLabel"),
    confirmVariant: "destructive",
    onConfirm: apply,
  });
}

function confirmStop(target: FolderMenuTarget, onChanged: () => void): void {
  Dialog.confirm({
    title: t("folderStopWatchingLabel"),
    description: t("folderStopDescription", {
      count: target.imported,
      amount: formatNumber(target.imported),
      name: target.name,
    }),
    confirmLabel: t("stopLabel"),
    onConfirm: async () => {
      await window.pond.query("autoImport.remove", { id: target.id });
      onChanged();
    },
  });
}

/** The folder menu as Settings rows, for the details dialog. */
export function buildFolderRows(
  target: FolderMenuTarget,
  onChanged: () => void,
): SourceActionSections {
  const location: SourceActionSections["profile"] = target.remote
    ? [
        {
          id: "link",
          title: t("linkTitle"),
          value: target.path,
          actions: [
            { label: t("openLabel"), onClick: () => void revealFolder(target) },
            {
              label: t("copyLabel"),
              name: t("copyLinkLabel"),
              onClick: () => copyLink(target),
            },
          ],
        },
      ]
    : localRows(target, onChanged);
  const problem: SourceActionSections["connection"] =
    target.remote && target.problem
      ? [
          {
            id: "problem",
            title: t("statusFailedLabel"),
            description: remoteFolderProblemMessage(
              target.remote,
              target.problem,
            ),
            actions:
              target.problem === "signed-out"
                ? [
                    {
                      label: t("signInAgainLabel"),
                      onClick: () => void signInAgain(onChanged),
                    },
                  ]
                : [],
          },
        ]
      : [];
  return {
    kind:
      target.remote === "icloud-album"
        ? t("kindAlbumLabel")
        : t("kindFolderLabel"),
    profile: location,
    fetch: [],
    connection: [...problem, ...connectionRows(target, onChanged)],
  };
}

function localRows(
  target: FolderMenuTarget,
  onChanged: () => void,
): SourceActionSections["profile"] {
  return [
    {
      id: "location",
      title: t("locationTitle"),
      value: target.path,
      actions: [
        {
          label: REVEAL_LABEL,
          onClick: () => void revealFolder(target),
        },
        {
          label: t("changeLabel"),
          name: t("changeFolderLabel"),
          onClick: () => void pickWatchedFolder(target.id).then(onChanged),
        },
      ],
    },
    {
      id: "delete-after-import",
      title: t("deleteAfterImportTitle"),
      description:
        target.mode === "move"
          ? t("deleteAfterImportOnDescription")
          : t("deleteAfterImportOffDescription"),
      actions: [],
      toggle: {
        checked: target.mode === "move",
        onCheckedChange: (checked) =>
          setDeleteAfterImport(target, checked, onChanged),
      },
    },
  ];
}

function connectionRows(
  target: FolderMenuTarget,
  onChanged: () => void,
): SourceActionSections["connection"] {
  return [
    {
      id: "watching",
      title: target.watching
        ? t("pauseWatchingLabel")
        : t("resumeWatchingLabel"),
      description: target.watching
        ? t("pauseWatchingDescription")
        : t("resumeWatchingDescription"),
      actions: [
        {
          label: target.watching ? t("pauseLabel") : t("resumeLabel"),
          name: target.watching
            ? t("pauseWatchingLabel")
            : t("resumeWatchingLabel"),
          onClick: () => void setWatching(target, !target.watching, onChanged),
        },
      ],
    },
    {
      id: "remove",
      title: t("folderStopWatchingLabel"),
      description: t("filesStayDescription"),
      actions: [
        {
          label: t("stopLabel"),
          variant: "destructive",
          onClick: () => confirmStop(target, onChanged),
        },
      ],
    },
  ];
}

export function buildFolderMenu(
  target: FolderMenuTarget,
  onChanged: () => void,
): Array<MenuItemSpec> {
  const local = !target.remote;
  return [
    {
      type: "group",
      items: [
        local
          ? {
              label: REVEAL_LABEL,
              icon: <IconFolderOpen />,
              onClick: () => void revealFolder(target),
            }
          : {
              label: t("openLinkLabel"),
              icon: <IconOpenInNewWindow />,
              onClick: () => void revealFolder(target),
            },
        ...(local
          ? [
              {
                label: t("changeFolderLabel"),
                icon: <IconFolderPen />,
                onClick: () =>
                  void pickWatchedFolder(target.id).then(onChanged),
              },
            ]
          : []),
        ...(target.problem === "signed-out"
          ? [
              {
                label: t("signInAgainLabel"),
                icon: <IconUser />,
                onClick: () => void signInAgain(onChanged),
              },
            ]
          : []),
        {
          label: t("showSavedItemsLabel"),
          icon: <IconGrid />,
          onClick: () => viewAccountItems(target.id),
        },
      ],
    },
    { type: "separator" },
    {
      type: "group",
      items: [
        local
          ? {
              label: t("copyFolderPathLabel"),
              icon: <IconCopy />,
              onClick: () =>
                void copyText(
                  target.path,
                  "source-copy-folder-path",
                  t("folderPathCopiedMessage"),
                ),
            }
          : {
              label: t("copyLinkLabel"),
              icon: <IconLink2 />,
              onClick: () => copyLink(target),
            },
        {
          label: t("copyConnectionIdLabel"),
          icon: <IconCopyId />,
          onClick: () =>
            void copyText(
              target.id,
              "source-copy-connection-id",
              t("connectionIdCopiedMessage"),
            ),
        },
      ],
    },
    { type: "separator" },
    {
      type: "group",
      items: [
        {
          label: target.watching
            ? t("pauseWatchingLabel")
            : t("resumeWatchingLabel"),
          icon: target.watching ? <IconMediaPause /> : <IconMediaPlay />,
          onClick: () => void setWatching(target, !target.watching, onChanged),
        },
        {
          label: t("folderStopWatchingLabel"),
          icon: <IconFolderXmark />,
          variant: "destructive",
          onClick: () => confirmStop(target, onChanged),
        },
      ],
    },
    /** An album or Drive folder is never changed by Pond, so there is nothing to delete after import. */
    ...(local
      ? [
          { type: "separator" as const },
          {
            type: "group" as const,
            items: [
              {
                type: "checkbox" as const,
                label: t("deleteAfterImportTitle"),
                icon: <IconTrash />,
                checked: target.mode === "move",
                onCheckedChange: (checked: boolean) =>
                  setDeleteAfterImport(target, checked, onChanged),
              },
            ],
          },
        ]
      : []),
  ];
}
