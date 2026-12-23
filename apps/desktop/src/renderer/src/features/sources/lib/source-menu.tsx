import {
  IconArchive,
  IconArrowUpRight,
  IconCopy,
  IconCopyId,
  IconGrid,
  IconLink2,
  IconNotepad,
  IconRefresh,
  IconSliders,
  IconTableDownload,
  IconTrash,
  IconXmark,
} from "@pond/icons";
import type { Source, WatchKind } from "@pond/schema/db";
import { watchHandleLabel } from "@pond/schema/watches";
import { Dialog } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { viewAccountItems } from "@/features/library";
import type { CardModel } from "@/features/sources/components/sync-monitor/lib/helpers";
import type { AccountRow } from "@/features/sources/hooks/use-accounts";
import type { WatchRow } from "@/features/sources/hooks/use-watches";
import { continuesDescription } from "@/features/sources/lib/continuation";
import { hasImportChoices } from "@/features/sources/lib/import-scope";
import { importMymindExport } from "@/features/sources/lib/mymind-export";
import { getSourceDef } from "@/features/sources/lib/registry";
import { sourceTargetUrl } from "@/features/sources/lib/source-target-url";
import { connectFlow } from "@/features/sources/state/connect-flow";
import { mymindConnectFlow } from "@/features/sources/state/mymind-connect-flow";
import { sourceDetail } from "@/features/sources/state/source-detail";
import { sourceFlow } from "@/features/sources/state/source-flow";
import { displayUrl, formatNumber } from "@/shared/lib/format";
import { notify } from "@/shared/lib/toast";

const t = messages("sources");

export interface SourceMenuTarget {
  id: string;
  type: "account" | "watch";
  source: Source;
  handle: string | null;
  label: string | null;
  watchKind?: WatchKind;
  model: CardModel;
  knownCount: number;
  lastError: string | null;
  importPending?: boolean;
  /** When Pond reads the rest of a list on its own. */
  continuation?: { at: string; tries?: number } | null;
}

export interface SourceMenuOptions {
  accounts?: ReadonlyArray<AccountRow>;
  onChanged?: () => void;
}

export function accountMenuTarget(
  account: AccountRow,
  model: CardModel,
): SourceMenuTarget {
  return {
    id: account.id,
    type: "account",
    source: account.source,
    handle: account.handle,
    label: account.label,
    model,
    knownCount: account.sync.knownCount,
    lastError: account.sync.lastError,
    importPending: account.sync.importPending,
    continuation: account.sync.continuation,
  };
}

export function watchMenuTarget(
  watch: WatchRow,
  model: CardModel,
): SourceMenuTarget {
  return {
    id: watch.id,
    type: "watch",
    source: watch.source,
    handle: watch.handle,
    label: watch.label,
    watchKind: watch.kind,
    model,
    knownCount: watch.sync.knownCount,
    lastError: watch.sync.lastError,
  };
}

function targetKind(target: SourceMenuTarget): string {
  switch (target.watchKind) {
    case "feed":
      return t("kindFeedLabel");
    case "playlist":
      return t("kindPlaylistLabel");
    case "list":
      return t("kindListLabel");
    case "board":
      return t("kindBoardLabel");
    case "cluster":
      return t("kindClusterLabel");
    case "channel":
      return t("kindChannelLabel");
    case "group":
      return t("kindGroupLabel");
    default:
      return t("kindProfileLabel");
  }
}

function identityKind(target: SourceMenuTarget): string {
  switch (target.watchKind) {
    case "feed":
      return t("identityFeedUrlLabel");
    case "playlist":
      return t("identityPlaylistIdLabel");
    case "list":
      return t("identityListIdLabel");
    case "board":
      return t("identityBoardPathLabel");
    case "cluster":
      return t("identityClusterPathLabel");
    case "channel":
      return t("identityChannelHandleLabel");
    case "group":
      return t("identityGroupHandleLabel");
    default:
      return t("identityUsernameLabel");
  }
}

function targetName(target: SourceMenuTarget): string {
  if (target.label) return target.label;
  if (target.handle) {
    return watchHandleLabel(target.handle, target.watchKind);
  }
  return getSourceDef(target.source).label;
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

function profileItems(target: SourceMenuTarget): Array<MenuItemSpec> {
  const sourceLabel = getSourceDef(target.source).label;
  const kind = targetKind(target);
  const url = sourceTargetUrl({
    source: target.source,
    handle: target.handle,
    kind: target.watchKind,
  });
  return [
    {
      label: t("menuOpenProfileLabel", { source: sourceLabel, kind }),
      icon: <IconArrowUpRight />,
      hidden: !url,
      onClick: url
        ? () => {
            void window.pond.openExternal(url).then((result) => {
              if (result.ok) return;
              notify({
                id: "source-open-profile",
                title: t("menuOpenFailedMessage", { source: sourceLabel }),
              });
            });
          }
        : undefined,
    },
    {
      label: t("showSavedItemsLabel"),
      icon: <IconGrid />,
      onClick: () => viewAccountItems(target.id),
    },
  ];
}

function copyItems(target: SourceMenuTarget): Array<MenuItemSpec> {
  const kind = targetKind(target);
  const identity = identityKind(target);
  const url = sourceTargetUrl({
    source: target.source,
    handle: target.handle,
    kind: target.watchKind,
  });
  return [
    {
      label: t("menuCopyLinkLabel", { kind }),
      icon: <IconLink2 />,
      hidden: !url,
      onClick: url
        ? () =>
            void copyText(
              url,
              "source-copy-link",
              t("menuLinkCopiedMessage", { kind }),
            )
        : undefined,
    },
    {
      label: t("menuCopyIdentityLabel", { identity }),
      icon: <IconCopy />,
      hidden: !target.handle,
      onClick: target.handle
        ? () =>
            void copyText(
              target.handle ?? "",
              "source-copy-identity",
              t("menuIdentityCopiedMessage", { identity }),
            )
        : undefined,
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
  ];
}

function primaryFetchItem(target: SourceMenuTarget): MenuItemSpec {
  if (target.model.tone === "run") {
    return {
      label: t("cancelFetchLabel"),
      icon: <IconXmark />,
      onClick: () => void window.pond.syncCancel(target.id),
    };
  }
  return {
    label:
      target.model.tone === "err"
        ? t("retryFetchLabel")
        : t("fetchNewSavesLabel"),
    icon: <IconRefresh />,
    disabled: !target.model.connected,
    onClick: () => void window.pond.syncRunNow(target.id),
  };
}

function importScopeItem(target: SourceMenuTarget): MenuItemSpec | null {
  if (target.type !== "account") return null;
  if (!target.importPending && !hasImportChoices(target.source)) return null;
  return {
    label: t("menuChooseImportLabel"),
    icon: <IconSliders />,
    onClick: () => sourceDetail.openAccount(target.id, "filters"),
  };
}

function olderFetchItem(target: SourceMenuTarget): MenuItemSpec {
  return {
    label: t("fetchOlderSavesLabel"),
    icon: <IconArchive />,
    disabled:
      !target.model.connected ||
      target.model.tone === "run" ||
      target.importPending === true,
    onClick: () => void window.pond.syncRunNow(target.id, { forceFull: true }),
  };
}

function fetchItems(target: SourceMenuTarget): Array<MenuItemSpec> {
  const scopeItem = importScopeItem(target);
  const items: Array<MenuItemSpec> = target.importPending
    ? []
    : [primaryFetchItem(target)];
  if (scopeItem) items.push(scopeItem);
  if (target.type === "watch") {
    items.push(olderFetchItem(target));
  } else if (target.source === "mymind") {
    items.push({
      label: t("importOlderSavesLabel"),
      icon: <IconArchive />,
      onClick: () => void importMymindExport(),
    });
  } else {
    items.push(
      olderFetchItem(target),
      {
        label: t("fetchSaveDetailsLabel"),
        icon: <IconNotepad />,
        disabled: !target.model.connected,
        onClick: () =>
          void window.pond.refreshBackfillStart({ source: target.source }),
      },
      {
        label: t("fetchOriginalMediaLabel"),
        icon: <IconTableDownload />,
        disabled: !target.model.connected,
        onClick: () => confirmOriginalMedia(target.source),
      },
    );
  }
  if (target.model.tone === "err" && target.lastError) {
    items.push({
      label: t("copyLastFetchErrorLabel"),
      icon: <IconCopy />,
      onClick: () =>
        void copyText(
          target.lastError ?? "",
          "source-copy-fetch-error",
          t("fetchErrorCopiedMessage"),
        ),
    });
  }
  return items;
}

function confirmOriginalMedia(source: Source): void {
  const sourceLabel = getSourceDef(source).label;
  Dialog.confirm({
    title: t("fetchOriginalMediaLabel"),
    description: t("originalMediaDescription", { source: sourceLabel }),
    confirmLabel: t("fetchLabel"),
    onConfirm: async () => {
      await window.pond.refreshBackfillStart({ source, overwrite: true });
    },
  });
}

function startSourceSignIn(
  source: Source,
  accounts: ReadonlyArray<AccountRow>,
  accountId?: string,
): void {
  if (source === "mymind") {
    mymindConnectFlow.start(accountId);
    return;
  }
  connectFlow.start(
    source,
    accounts.flatMap((account) => (account.connected ? [account.id] : [])),
  );
  sourceFlow.open("connect-wait");
}

function confirmRemove(target: SourceMenuTarget, onChanged: () => void): void {
  const values = {
    count: target.knownCount,
    amount: formatNumber(target.knownCount),
    name: targetName(target),
  };
  if (target.type === "watch") {
    Dialog.confirm({
      title: t("stopWatchingLabel"),
      description: t("stopWatchingDescription", values),
      confirmLabel: t("stopLabel"),
      onConfirm: async () => {
        await window.pond.query("watches.remove", { watchId: target.id });
        onChanged();
        sourceDetail.close();
      },
    });
    return;
  }

  Dialog.confirm({
    title: t("disconnectTitle"),
    description: t("disconnectDescription", values),
    confirmLabel: t("disconnectLabel"),
    onConfirm: async () => {
      await window.pond.query("accounts.disconnect", { accountId: target.id });
      onChanged();
      sourceDetail.close();
    },
  });
}

function connectionItems(
  target: SourceMenuTarget,
  options: SourceMenuOptions,
): Array<MenuItemSpec> {
  const sourceLabel = getSourceDef(target.source).label;
  const items: Array<MenuItemSpec> = [];
  if (target.type === "account") {
    items.push({
      label:
        target.source === "mymind"
          ? t("reconnectLabel")
          : t("signInAgainLabel"),
      icon: <IconLink2 />,
      onClick: () =>
        startSourceSignIn(target.source, options.accounts ?? [], target.id),
    });
  }
  items.push({
    label:
      target.type === "account"
        ? t("menuDisconnectSourceLabel", { source: sourceLabel })
        : t("stopWatchingLabel"),
    icon: <IconTrash />,
    variant: "destructive",
    onClick: () =>
      confirmRemove(target, options.onChanged ?? sourceDetail.changed),
  });
  return items;
}

function singleSourceMenu(
  target: SourceMenuTarget,
  options: SourceMenuOptions,
): Array<MenuItemSpec> {
  return [
    { type: "group", items: profileItems(target) },
    { type: "separator" },
    { type: "group", items: copyItems(target) },
    { type: "separator" },
    { type: "group", items: fetchItems(target) },
    { type: "separator" },
    {
      type: "group",
      items: connectionItems(target, options),
    },
  ];
}

export interface SourceActionButton {
  label: string;
  /** Names the action for assistive tech when the label alone is ambiguous. */
  name?: string;
  variant?: "secondary" | "destructive";
  onClick: () => void;
}

export interface SourceActionRow {
  id: string;
  title: string;
  description?: string;
  value?: string;
  disabled?: boolean;
  actions: Array<SourceActionButton>;
  /** An on/off setting, shown as a switch after any actions. */
  toggle?: {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
  };
}

export interface SourceActionSections {
  /** Titles the profile section by what the target is: Profile, Playlist, Board. */
  kind: string;
  profile: Array<SourceActionRow>;
  fetch: Array<SourceActionRow>;
  connection: Array<SourceActionRow>;
}

function profileRows(target: SourceMenuTarget): Array<SourceActionRow> {
  const sourceLabel = getSourceDef(target.source).label;
  const kind = targetKind(target);
  const identity = identityKind(target);
  const url = sourceTargetUrl({
    source: target.source,
    handle: target.handle,
    kind: target.watchKind,
  });
  const rows: Array<SourceActionRow> = [];
  if (url) {
    rows.push({
      id: "link",
      title: t("profileLinkTitle", { source: sourceLabel, kind }),
      value: displayUrl(url),
      actions: [
        {
          label: t("copyLabel"),
          name: t("menuCopyLinkLabel", { kind }),
          onClick: () =>
            void copyText(
              url,
              "source-copy-link",
              t("menuLinkCopiedMessage", { kind }),
            ),
        },
        {
          label: t("openLabel"),
          name: t("menuOpenProfileLabel", { source: sourceLabel, kind }),
          onClick: () => {
            void window.pond.openExternal(url).then((result) => {
              if (result.ok) return;
              notify({
                id: "source-open-profile",
                title: t("menuOpenFailedMessage", { source: sourceLabel }),
              });
            });
          },
        },
      ],
    });
  }
  if (target.handle) {
    const handle = target.handle;
    rows.push({
      id: "identity",
      title: identity,
      value: handle,
      actions: [
        {
          label: t("copyLabel"),
          name: t("menuCopyIdentityLabel", { identity }),
          onClick: () =>
            void copyText(
              handle,
              "source-copy-identity",
              t("menuIdentityCopiedMessage", { identity }),
            ),
        },
      ],
    });
  }
  rows.push(
    {
      id: "connection-id",
      title: t("connectionIdTitle"),
      value: target.id,
      actions: [
        {
          label: t("copyLabel"),
          name: t("copyConnectionIdLabel"),
          onClick: () =>
            void copyText(
              target.id,
              "source-copy-connection-id",
              t("connectionIdCopiedMessage"),
            ),
        },
      ],
    },
    {
      id: "saved",
      title: t("savedItemsTitle"),
      value: formatNumber(target.knownCount),
      actions: [
        {
          label: t("showLabel"),
          name: t("showSavedItemsLabel"),
          onClick: () => viewAccountItems(target.id),
        },
      ],
    },
  );
  return rows;
}

function fetchRows(target: SourceMenuTarget): Array<SourceActionRow> {
  const sourceLabel = getSourceDef(target.source).label;
  const { connected, tone } = target.model;
  const pending = target.importPending === true;
  const rows: Array<SourceActionRow> = [];
  if (tone === "err" && target.lastError) {
    const error = target.lastError;
    rows.push({
      id: "error",
      title: t("lastFetchErrorTitle"),
      description: error,
      actions: [
        {
          label: t("copyLabel"),
          name: t("copyLastFetchErrorLabel"),
          onClick: () =>
            void copyText(
              error,
              "source-copy-fetch-error",
              t("fetchErrorCopiedMessage"),
            ),
        },
      ],
    });
  }
  if (tone !== "run" && target.continuation) {
    rows.push({
      id: "rest",
      title: t("restOfListTitle"),
      description: continuesDescription(target.continuation, sourceLabel),
      actions: [
        {
          label: t("cancelLabel"),
          name: t("cancelRestOfListLabel"),
          onClick: () => void window.pond.syncCancel(target.id),
        },
      ],
    });
  }
  rows.push({
    id: "new",
    title: t("fetchNewSavesLabel"),
    description:
      tone === "run"
        ? t("fetchRunningDescription")
        : t("fetchNewDescription", { source: sourceLabel }),
    disabled: pending || (tone !== "run" && !connected),
    actions: [
      tone === "run"
        ? {
            label: t("cancelLabel"),
            name: t("cancelFetchLabel"),
            onClick: () => void window.pond.syncCancel(target.id),
          }
        : {
            label: tone === "err" ? t("retryLabel") : t("fetchLabel"),
            name:
              tone === "err" ? t("retryFetchLabel") : t("fetchNewSavesLabel"),
            onClick: () => void window.pond.syncRunNow(target.id),
          },
    ],
  });
  const olderRow: SourceActionRow = {
    id: "older",
    title: t("fetchOlderSavesLabel"),
    description:
      target.type === "watch"
        ? t("fetchOlderWatchDescription")
        : t("fetchOlderAccountDescription"),
    disabled: pending || !connected || tone === "run",
    actions: [
      {
        label: t("fetchLabel"),
        name: t("fetchOlderSavesLabel"),
        onClick: () =>
          void window.pond.syncRunNow(target.id, { forceFull: true }),
      },
    ],
  };
  if (target.type !== "account") {
    rows.push(olderRow);
    return rows;
  }
  if (target.source === "mymind") {
    rows.push({
      id: "older",
      title: t("importOlderSavesLabel"),
      description: t("importOlderDescription"),
      actions: [
        {
          label: t("importExportLabel"),
          onClick: () => void importMymindExport(),
        },
      ],
    });
    return rows;
  }
  rows.push(
    olderRow,
    {
      id: "details",
      title: t("fetchSaveDetailsLabel"),
      description: t("fetchDetailsDescription", { source: sourceLabel }),
      disabled: pending || !connected,
      actions: [
        {
          label: t("fetchLabel"),
          name: t("fetchSaveDetailsLabel"),
          onClick: () =>
            void window.pond.refreshBackfillStart({ source: target.source }),
        },
      ],
    },
    {
      id: "media",
      title: t("fetchOriginalMediaLabel"),
      description: t("fetchMediaDescription", { source: sourceLabel }),
      disabled: pending || !connected,
      actions: [
        {
          label: t("fetchLabel"),
          name: t("fetchOriginalMediaLabel"),
          onClick: () => confirmOriginalMedia(target.source),
        },
      ],
    },
  );
  return rows;
}

function connectionRows(
  target: SourceMenuTarget,
  options: SourceMenuOptions,
): Array<SourceActionRow> {
  const sourceLabel = getSourceDef(target.source).label;
  const remove = () =>
    confirmRemove(target, options.onChanged ?? sourceDetail.changed);
  if (target.type !== "account") {
    return [
      {
        id: "remove",
        title: t("stopWatchingLabel"),
        description: t("savesStayDescription"),
        actions: [
          { label: t("stopLabel"), variant: "destructive", onClick: remove },
        ],
      },
    ];
  }
  return [
    {
      id: "sign-in",
      title:
        target.source === "mymind"
          ? t("reconnectLabel")
          : t("signInAgainLabel"),
      description:
        target.source === "mymind"
          ? t("mymindReconnectDescription")
          : t("signInAgainDescription", { source: sourceLabel }),
      actions: [
        {
          label:
            target.source === "mymind" ? t("reconnectLabel") : t("signInLabel"),
          onClick: () =>
            startSourceSignIn(target.source, options.accounts ?? [], target.id),
        },
      ],
    },
    {
      id: "remove",
      title: t("menuDisconnectSourceLabel", { source: sourceLabel }),
      description: t("savesStayDescription"),
      actions: [
        {
          label: t("disconnectLabel"),
          variant: "destructive",
          onClick: remove,
        },
      ],
    },
  ];
}

/** The single-target menu as Settings rows, for the details dialog. */
export function buildSourceActionRows(
  target: SourceMenuTarget,
  options: SourceMenuOptions = {},
): SourceActionSections {
  return {
    kind: targetKind(target),
    profile: profileRows(target),
    fetch: fetchRows(target),
    connection: connectionRows(target, options),
  };
}

/** Whether Fetch New Saves would start a run: an account still waiting for its import choice skips it. */
export function canFetchNewSaves(
  target: Pick<SourceMenuTarget, "model" | "importPending">,
): boolean {
  return (
    target.model.connected &&
    target.model.tone !== "run" &&
    target.importPending !== true
  );
}

function batchSourceMenu(
  targets: ReadonlyArray<SourceMenuTarget>,
): Array<MenuItemSpec> {
  const fetchable = targets.filter(canFetchNewSaves);
  return [
    {
      type: "group",
      items: [
        {
          label: t("showSavedItemsLabel"),
          icon: <IconGrid />,
          onClick: () => viewAccountItems(targets.map((target) => target.id)),
        },
      ],
    },
    { type: "separator" },
    {
      type: "group",
      items: [
        {
          label: t("fetchNewSavesLabel"),
          icon: <IconRefresh />,
          disabled: fetchable.length === 0,
          onClick: () => {
            for (const target of fetchable) {
              void window.pond.syncRunNow(target.id);
            }
          },
        },
      ],
    },
  ];
}

function isTargetList(
  value: SourceMenuTarget | ReadonlyArray<SourceMenuTarget>,
): value is ReadonlyArray<SourceMenuTarget> {
  return Array.isArray(value);
}

export function buildSourceActionMenu(
  targetOrTargets: SourceMenuTarget | ReadonlyArray<SourceMenuTarget>,
  options: SourceMenuOptions = {},
): Array<MenuItemSpec> {
  const targets = isTargetList(targetOrTargets)
    ? targetOrTargets
    : [targetOrTargets];
  const target = targets[0];
  if (!target) return [];
  return targets.length === 1
    ? singleSourceMenu(target, options)
    : batchSourceMenu(targets);
}
