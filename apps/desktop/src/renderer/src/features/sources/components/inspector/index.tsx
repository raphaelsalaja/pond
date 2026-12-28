import {
  IconCalendar,
  IconFolder,
  IconGauge,
  IconHistory,
  IconLink2,
  IconNut,
  IconSliders,
} from "@pond/icons";
import type { Source } from "@pond/schema/db";
import { DOWNLOAD_SOURCE_IDS, sourceLabel } from "@pond/schema/sources";
import { watchHandleLabel } from "@pond/schema/watches";
import { Button, Input, Settings, Sidebar, Switch } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import type { SourceTargetInput } from "@shared/account-contracts";
import { messages } from "@shared/i18n";
import { watchSourceName } from "@shared/watch-source";
import { useQueryClient } from "@tanstack/react-query";
import Fuse from "fuse.js";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useCommandContext } from "@/features/library";
import { HeroAvatar } from "@/features/sources/components/flow/detail/hero-avatar";
import {
  ImportScopeFilters,
  ImportScopeLists,
  ImportScopeStatus,
  useImportScopeDraft,
} from "@/features/sources/components/flow/import-scope";
import {
  FolderActivity,
  SourceActivity,
} from "@/features/sources/components/inspector/activity";
import { SourceOverview } from "@/features/sources/components/inspector/overview";
import type {
  SourceIdentity,
  SourceImport,
} from "@/features/sources/components/inspector/overview";
import { SourceSchedule } from "@/features/sources/components/inspector/schedule";
import {
  buildFolderMenu,
  buildFolderRows,
} from "@/features/sources/components/page/lib/folder-menu";
import { watchTypeLabel } from "@/features/sources/components/page/lib/helpers";
import { BrandTile } from "@/features/sources/components/sync-monitor-source-tile";
import { cardModel } from "@/features/sources/components/sync-monitor/lib/helpers";
import type { CardModel } from "@/features/sources/components/sync-monitor/lib/helpers";
import { useAccounts } from "@/features/sources/hooks/use-accounts";
import type { AccountRow } from "@/features/sources/hooks/use-accounts";
import {
  useWatchedFolders,
  remoteFolderProblemMessage,
  remoteFolderService,
  watchedFolderName,
  watchedFolderTitle,
} from "@/features/sources/hooks/use-watched-folder";
import { useWatches } from "@/features/sources/hooks/use-watches";
import type { WatchRow } from "@/features/sources/hooks/use-watches";
import type { SourceFetchPrefs } from "@/features/sources/lib/fetch-prefs";
import {
  hasImportChoices,
  hasImportFilters,
  hasImportLists,
} from "@/features/sources/lib/import-scope";
import { getSourceDef } from "@/features/sources/lib/registry";
import {
  accountMenuTarget,
  buildSourceActionMenu,
  buildSourceActionRows,
  watchMenuTarget,
} from "@/features/sources/lib/source-menu";
import type {
  SourceActionRow,
  SourceActionSections,
} from "@/features/sources/lib/source-menu";
import {
  sourceDetail,
  sourceDetailHref,
} from "@/features/sources/state/source-detail";
import type {
  SourceDetailsKind,
  SourceDetailsPage,
  SourceDetailTarget,
} from "@/features/sources/state/source-detail";
import { useSyncByAccount } from "@/features/sources/state/sync-monitor";
import { SearchChrome } from "@/shared/components/search-chrome";
import { SpecMoreMenu } from "@/shared/components/spec-context-menu";
import { getAppHistory } from "@/shared/lib/app-router";
import { formatNumber, formatTimestampLine } from "@/shared/lib/format";
import { openSettings } from "@/shared/lib/open-settings";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";
import styles from "./styles.module.css";

const t = messages("sources");

/** Loaded on demand: Rules read Accounts and Watches from this feature, so a static import would be a cycle. */
const OwnerRules = lazy(() =>
  import("@/features/rules").then((module) => ({ default: module.OwnerRules })),
);

type SourceDetailGroup = "import" | "fetching" | "end";

const GROUP_LABELS = {
  import: t("groupImportLabel"),
  fetching: t("groupFetchingLabel"),
  end: undefined,
} satisfies Record<SourceDetailGroup, string | undefined>;

export interface SourceDetailPageDef {
  id: SourceDetailsPage;
  label: string;
  icon: ReactNode;
  /** Pages without a group lead the sidebar. */
  group?: SourceDetailGroup;
  description?: string;
  /** Row titles on the page, so sidebar search finds the page by them. */
  items?: Array<string>;
  /** The page draws its own heading. */
  bare?: boolean;
  content: ReactNode;
}

interface PageResult {
  page: SourceDetailPageDef;
  items: Array<string>;
}

function searchPages(
  pages: ReadonlyArray<SourceDetailPageDef>,
  needle: string,
): Array<PageResult> {
  const entries = pages.flatMap((page) => [
    { page, title: page.label, description: page.description ?? "" },
    ...(page.items ?? []).map((title) => ({ page, title, description: "" })),
  ]);
  const fuse = new Fuse(entries, {
    ignoreLocation: true,
    threshold: 0.3,
    keys: [
      { name: "title", weight: 3 },
      { name: "description", weight: 1 },
    ],
  });
  const byPage = new Map<SourceDetailsPage, PageResult>();
  for (const { item } of fuse.search(needle)) {
    let result = byPage.get(item.page.id);
    if (!result) {
      result = { page: item.page, items: [] };
      byPage.set(item.page.id, result);
    }
    if (item.title !== item.page.label && !result.items.includes(item.title)) {
      result.items.push(item.title);
    }
  }
  return [...byPage.values()];
}

function groupPages(pages: ReadonlyArray<SourceDetailPageDef>): Array<{
  group: SourceDetailGroup | "top";
  pages: Array<SourceDetailPageDef>;
}> {
  const order: Array<SourceDetailGroup | "top"> = [
    "top",
    "import",
    "fetching",
    "end",
  ];
  return order.flatMap((group) => {
    const grouped = pages.filter((page) => (page.group ?? "top") === group);
    return grouped.length > 0 ? [{ group, pages: grouped }] : [];
  });
}

const NO_PAGES: ReadonlyArray<SourceDetailPageDef> = [];

export type SourceDetailModel =
  | { status: "loading" }
  | { status: "missing" }
  | {
      status: "ready";
      name: string;
      /** The site the source comes from, shown beside the name. Null for local folders. */
      site: Source | null;
      pages: Array<SourceDetailPageDef>;
      initialPage: SourceDetailsPage;
      /** Mounted beside every page so switching pages keeps shared state. */
      effect?: ReactNode;
      /** The source's action menu, shown from the sidebar header's ⋯ button. */
      menu?: () => Array<MenuItemSpec>;
    };

export function SourceDetailSidebar({ kind, id, page }: SourceDetailTarget) {
  return (
    <SourceDetailData kind={kind} id={id}>
      {(model) => (
        <SourceDetailNavView
          model={model}
          page={page}
          onSelect={(next) =>
            getAppHistory()?.replace(sourceDetailHref(kind, id, next))
          }
        />
      )}
    </SourceDetailData>
  );
}

export function SourceDetail({ kind, id, page }: SourceDetailTarget) {
  return (
    <SourceDetailData kind={kind} id={id}>
      {(model) => (
        <>
          <SourceDetailName
            name={model.status === "ready" ? model.name : null}
          />
          <SourceDetailView model={model} page={page} />
        </>
      )}
    </SourceDetailData>
  );
}

function SourceDetailName({ name }: { name: string | null }) {
  useEffect(() => {
    sourceDetail.setName(name);
  }, [name]);
  useEffect(() => () => sourceDetail.setName(null), []);
  return null;
}

function SourceDetailData({
  kind,
  id,
  children,
}: {
  kind: SourceDetailsKind;
  id: string;
  children: (model: SourceDetailModel) => ReactNode;
}) {
  if (kind === "folder") return <FolderData id={id}>{children}</FolderData>;
  if (kind === "watch") return <WatchData id={id}>{children}</WatchData>;
  return <AccountData id={id}>{children}</AccountData>;
}

function resolveSourceDetailPage(
  model: SourceDetailModel,
  requested?: SourceDetailsPage,
): SourceDetailPageDef | null {
  if (model.status !== "ready") return null;
  const find = (id?: SourceDetailsPage) =>
    id ? model.pages.find((page) => page.id === id) : undefined;
  return find(requested) ?? find(model.initialPage) ?? model.pages[0] ?? null;
}

export function SourceDetailNavView({
  model,
  page,
  onSelect,
}: {
  model: SourceDetailModel;
  page?: SourceDetailsPage;
  onSelect: (page: SourceDetailsPage) => void;
}) {
  const active = resolveSourceDetailPage(model, page);
  const [query, setQuery] = useState("");
  const needle = query.trim();
  const pages = model.status === "ready" ? model.pages : NO_PAGES;
  const results = useMemo(
    () => (needle ? searchPages(pages, needle) : null),
    [pages, needle],
  );
  const pageItem = (item: SourceDetailPageDef) => {
    const current = item.id === active?.id;
    return (
      <Sidebar.Item
        key={item.id}
        data-status={current ? "active" : undefined}
        aria-current={current ? "page" : undefined}
        onClick={() => onSelect(item.id)}
      >
        <Sidebar.Icon>{item.icon}</Sidebar.Icon>
        <Sidebar.ItemLabel>{item.label}</Sidebar.ItemLabel>
      </Sidebar.Item>
    );
  };
  if (model.status !== "ready") return null;
  return (
    <>
      <Sidebar.GroupHeader>
        <Sidebar.GroupLabel>
          {model.site
            ? (() => {
                const siteLabel = getSourceDef(model.site).label;
                const redundant = model.name === siteLabel;
                return (
                  <span
                    className={styles.site}
                    role={redundant ? undefined : "img"}
                    aria-label={redundant ? undefined : siteLabel}
                    aria-hidden={redundant || undefined}
                  >
                    <BrandTile source={model.site} size={16} />
                  </span>
                );
              })()
            : null}
          {model.name}
        </Sidebar.GroupLabel>
        {model.menu ? (
          <SpecMoreMenu
            label={t("moreSourceActionsLabel")}
            buildItems={model.menu}
          />
        ) : null}
      </Sidebar.GroupHeader>
      <SearchChrome.Root>
        <SearchChrome.Field
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={t("searchSourceSettingsLabel")}
        />
      </SearchChrome.Root>
      {results === null ? (
        groupPages(model.pages).map(({ group, pages }) => {
          const label = group === "top" ? undefined : GROUP_LABELS[group];
          return (
            <Sidebar.Group key={group}>
              {label ? <Sidebar.GroupLabel>{label}</Sidebar.GroupLabel> : null}
              {pages.map(pageItem)}
            </Sidebar.Group>
          );
        })
      ) : results.length === 0 ? (
        <Sidebar.Group>
          <Sidebar.Empty>{t("noSettingsMatchMessage")}</Sidebar.Empty>
        </Sidebar.Group>
      ) : (
        results.map(({ page: result, items }) => (
          <Sidebar.Group key={result.id}>
            {pageItem(result)}
            {items.map((title) => (
              <Sidebar.ResultButton
                key={title}
                onClick={() => onSelect(result.id)}
              >
                {title}
              </Sidebar.ResultButton>
            ))}
          </Sidebar.Group>
        ))
      )}
    </>
  );
}

export function SourceDetailView({
  model,
  page,
}: {
  model: SourceDetailModel;
  page?: SourceDetailsPage;
}) {
  const active = resolveSourceDetailPage(model, page);
  if (model.status !== "ready" || !active) {
    return (
      <div className={styles.page} data-scroll-fade="vertical">
        <p className={styles.unavailable} role="status">
          {model.status === "loading"
            ? t("detailLoadingMessage")
            : t("detailUnavailableMessage")}
        </p>
      </div>
    );
  }
  return (
    <div className={styles.page} data-scroll-fade="vertical">
      {model.effect}
      <Settings.Page>
        {active.bare ? null : (
          <Settings.Header>
            <Settings.HeaderText>
              <Settings.Title>{active.label}</Settings.Title>
              {active.description ? (
                <Settings.Description>
                  {active.description}
                </Settings.Description>
              ) : null}
            </Settings.HeaderText>
          </Settings.Header>
        )}
        {active.content}
      </Settings.Page>
    </div>
  );
}

function fetchedLabel(model: CardModel): string {
  if (model.lastText === "now") return t("fetchingNowStatus");
  if (model.lastText === "—") return t("notFetchedYetStatus");
  return t("lastFetchedStatus", { time: model.lastText });
}

function FolderData({
  id,
  children,
}: {
  id: string;
  children: (model: SourceDetailModel) => ReactNode;
}) {
  const folders = useWatchedFolders();
  const client = useQueryClient();
  const status = folders.data?.find((folder) => folder.id === id);
  const changed = () => {
    void client.invalidateQueries({ queryKey: ["watched-folder"] });
  };
  const target = status
    ? {
        id: status.id,
        name: watchedFolderTitle(status),
        path: status.path,
        imported: status.history.filter((item) => item.ok).length,
        watching: status.enabled,
        mode: status.mode,
        remote: status.remote?.kind,
        problem: status.problem,
      }
    : null;
  const menu = target ? () => buildFolderMenu(target, changed) : null;
  useCommandContext(t("currentSourceLabel"), menu);
  if (!status || !target) {
    return children({ status: folders.isPending ? "loading" : "missing" });
  }
  const service = status.remote
    ? remoteFolderService(status.remote.kind)
    : null;
  const pathName = service ?? watchedFolderName(status.path);
  const lastMs = status.history.find((item) => item.ok)?.at ?? null;
  return children(
    sourceDetailModel({
      title: target.name,
      handle: pathName,
      description:
        status.remote && status.problem && status.enabled
          ? remoteFolderProblemMessage(status.remote.kind, status.problem)
          : lastMs === null
            ? t("nothingImportedYetStatus")
            : t("lastImportedStatus", { time: relativeTimeFromMs(lastMs) }),
      source: "local",
      nickname: status.label ?? "",
      actions: buildFolderRows(target, changed),
      properties: [
        { label: t("sourceLabel"), value: service ?? t("localLabel") },
        {
          label: t("typeLabel"),
          value:
            status.remote?.kind === "icloud-album"
              ? t("kindAlbumLabel")
              : t("kindFolderLabel"),
        },
        {
          label: t("importedItemsLabel"),
          value: formatNumber(target.imported),
        },
        {
          label: t("statusLabel"),
          value: !status.enabled
            ? t("statusPausedLabel")
            : status.problem
              ? t("statusFailedLabel")
              : t("statusWatchingLabel"),
        },
        ...(status.checkedAt === undefined
          ? []
          : [
              {
                label: t("lastCheckedLabel"),
                value: relativeTimeFromMs(status.checkedAt),
              },
            ]),
      ],
      overview: overviewPage(
        id,
        "local",
        cardModel(undefined),
        { name: target.name, handle: pathName },
        status.history,
      ),
      pages: [
        organizePage(id, target.name),
        {
          ...activityPage(id, "local"),
          group: "import",
          description: t("folderActivityDescription"),
          content: <FolderActivity imports={status.history} />,
        },
      ],
      initialPage: "overview",
      onNicknameSave: async (value) => {
        const label = value.trim() || null;
        if (label === status.label) return;
        await window.pond.query("autoImport.set", { id, label });
        changed();
      },
      menu: menu ?? undefined,
    }),
  );
}

function AccountData({
  id,
  children,
}: {
  id: string;
  children: (model: SourceDetailModel) => ReactNode;
}) {
  const { accounts, loading, refetch } = useAccounts();
  const account = accounts.find((row) => row.id === id);
  const byAccount = useSyncByAccount();
  const menu = account
    ? () =>
        buildSourceActionMenu(
          accountMenuTarget(account, cardModel(byAccount[account.id])),
          {
            accounts,
            onChanged: () => {
              void refetch();
              sourceDetail.changed();
            },
          },
        )
    : null;
  useCommandContext(t("currentSourceLabel"), menu);
  if (!account) {
    return children({ status: loading ? "loading" : "missing" });
  }
  const model = cardModel(byAccount[account.id]);
  const changed = () => {
    void refetch();
    sourceDetail.changed();
  };
  const actions = buildSourceActionRows(accountMenuTarget(account, model), {
    accounts,
    onChanged: changed,
  });
  const imports =
    account.sync.importPending || hasImportChoices(account.source);
  const filters = hasImportFilters(account.source);
  const lists = hasImportLists(account.source) || !filters;
  const target = { kind: "account", id: account.id } as const;
  const pages: Array<SourceDetailPageDef> = [];
  if (imports) {
    pages.push({
      id: "filters",
      label: t("filtersPageLabel"),
      icon: <IconSliders />,
      group: "import",
      description: t("filtersPageDescription"),
      items: [
        ...(lists
          ? [t("listsTitle"), t("collectionsTitle"), t("addToFoldersLabel")]
          : []),
        ...(filters ? [t("postTypesLabel"), t("dateLabel")] : []),
      ],
      content: (
        <>
          <ImportScopeStatus />
          {lists ? (
            <Settings.Section>
              <Settings.SectionTitle>{t("listsTitle")}</Settings.SectionTitle>
              <ImportScopeLists accountId={account.id} />
            </Settings.Section>
          ) : null}
          {filters ? (
            <Settings.Section>
              <Settings.SectionTitle>{t("postsTitle")}</Settings.SectionTitle>
              <ImportScopeFilters accountId={account.id} />
            </Settings.Section>
          ) : null}
        </>
      ),
    });
  }
  pages.push(
    organizePage(
      account.id,
      `${sourceLabel(account.source)} ${account.label || account.handle || ""}`.trim(),
    ),
    schedulePage(target, account.sync, actions.fetch, model, changed),
    activityPage(account.id, account.source),
  );
  return children(
    sourceDetailModel({
      handle: account.handle ? `@${account.handle}` : null,
      source: account.source,
      avatarUrl: account.avatarUrl,
      nickname: account.label ?? "",
      actions,
      overview: overviewPage(account.id, account.source, model, {
        name: accountLabel(account),
        handle: account.handle ? `@${account.handle}` : null,
        avatarUrl: account.avatarUrl,
      }),
      pages,
      initialPage: account.sync.importPending ? "filters" : "overview",
      effect: imports ? (
        <ImportScopeDraft key={account.id} account={account} />
      ) : undefined,
      onNicknameSave: async (value) => {
        await saveAccountNickname(account, value);
        changed();
      },
      menu: menu ?? undefined,
    }),
  );
}

function ImportScopeDraft({ account }: { account: AccountRow }) {
  useImportScopeDraft(account);
  return null;
}

function WatchData({
  id,
  children,
}: {
  id: string;
  children: (model: SourceDetailModel) => ReactNode;
}) {
  const { watches, loading, refetch } = useWatches();
  const { accounts } = useAccounts();
  const watch = watches.find((row) => row.id === id);
  const byAccount = useSyncByAccount();
  const menu = watch
    ? () =>
        buildSourceActionMenu(
          watchMenuTarget(watch, cardModel(byAccount[watch.id])),
          {
            onChanged: () => {
              void refetch();
              sourceDetail.changed();
            },
          },
        )
    : null;
  useCommandContext(t("currentSourceLabel"), menu);
  if (!watch) {
    return children({ status: loading ? "loading" : "missing" });
  }
  const model = cardModel(byAccount[watch.id]);
  const changed = () => {
    void refetch();
    sourceDetail.changed();
  };
  const actions = buildSourceActionRows(watchMenuTarget(watch, model), {
    onChanged: changed,
  });
  const target = { kind: "watch", id: watch.id } as const;
  const handle = watchHandleLabel(watch.handle, watch.kind);
  return children(
    sourceDetailModel({
      handle,
      source: watch.source,
      avatarUrl: watch.avatarUrl,
      nickname: watch.label ?? "",
      actions,
      properties: watchProperties(watch, accounts),
      overview: overviewPage(watch.id, watch.source, model, {
        name: watch.label || handle,
        handle,
        avatarUrl: watch.avatarUrl,
      }),
      pages: [
        organizePage(
          watch.id,
          `${sourceLabel(watch.source)} ${watch.label || handle}`.trim(),
        ),
        schedulePage(target, watch.sync, actions.fetch, model, changed),
        activityPage(watch.id, watch.source),
      ],
      initialPage: "overview",
      onNicknameSave: async (value) => {
        await saveWatchNickname(watch, value);
        changed();
      },
      menu: menu ?? undefined,
    }),
  );
}

interface SourceInspectorProperty {
  label: string;
  value: string;
}

function addedLabel(value: string): string {
  return formatTimestampLine(value) || "—";
}

function accountLabel(account: AccountRow): string {
  if (account.label) return account.label;
  if (account.handle) return `@${account.handle}`;
  return getSourceDef(account.source).label;
}

function watchProperties(
  watch: WatchRow,
  accounts: ReadonlyArray<AccountRow>,
): Array<SourceInspectorProperty> {
  const properties: Array<SourceInspectorProperty> = [
    { label: t("sourceLabel"), value: watchSourceName(watch.source) },
    { label: t("typeLabel"), value: watchTypeLabel(watch.kind) },
    { label: t("addedLabel"), value: addedLabel(watch.addedAt) },
  ];
  const via = accounts.find((account) => account.id === watch.via);
  if (via) {
    properties.push({
      label: t("connectedViaLabel"),
      value: accountLabel(via),
    });
  }
  return properties;
}

async function saveAccountNickname(
  account: AccountRow,
  value: string,
): Promise<void> {
  const next = value.trim() || null;
  if (next === account.label) return;
  await window.pond.query("accounts.setLabel", {
    accountId: account.id,
    label: next,
  });
}

async function saveWatchNickname(
  watch: WatchRow,
  value: string,
): Promise<void> {
  const next = value.trim() || null;
  if (next === watch.label) return;
  await window.pond.query("watches.setLabel", {
    watchId: watch.id,
    label: next,
  });
}

export interface SourceDetailsProps {
  title?: string;
  description?: string;
  handle?: string | null;
  source: Source;
  avatarUrl?: string | null;
  nickname?: string;
  actions?: SourceActionSections;
  properties?: Array<SourceInspectorProperty>;
  /** Leads the sidebar, before General. */
  overview?: SourceDetailPageDef;
  /** Pages after General; Connection always comes last. */
  pages?: Array<SourceDetailPageDef>;
  initialPage?: SourceDetailsPage;
  effect?: ReactNode;
  onNicknameSave?: (value: string) => Promise<void>;
  menu?: () => Array<MenuItemSpec>;
}

export function sourceDetailModel({
  title,
  handle,
  description,
  source,
  avatarUrl,
  nickname = "",
  actions,
  properties = [],
  overview,
  pages = [],
  initialPage = "general",
  effect,
  onNicknameSave,
  menu,
}: SourceDetailsProps): SourceDetailModel {
  const general: SourceDetailPageDef = {
    id: "general",
    label: t("generalPageLabel"),
    icon: <IconNut />,
    description,
    items: [
      ...(source !== "local" && source !== "web"
        ? [t("profilePictureTitle"), t("mediaDownloadsTitle")]
        : []),
      ...(onNicknameSave ? [t("nicknameTitle")] : []),
      ...(actions?.profile ?? []).map((row) => row.title),
      ...properties.map((property) => property.label),
    ],
    content: (
      <GeneralPage
        handle={handle}
        source={source}
        avatarUrl={avatarUrl}
        nickname={nickname}
        properties={properties}
        actions={actions}
        onNicknameSave={onNicknameSave}
      />
    ),
  };
  const connection: SourceDetailPageDef | null =
    actions && actions.connection.length > 0
      ? {
          id: "connection",
          label: t("connectionPageLabel"),
          icon: <IconLink2 />,
          group: "end",
          items: actions.connection.map((row) => row.title),
          content: <ActionRows rows={actions.connection} />,
        }
      : null;
  return {
    status: "ready",
    name: title || handle || nickname || getSourceDef(source).label,
    site: source === "local" ? null : source,
    pages: [
      ...(overview ? [overview] : []),
      general,
      ...pages,
      ...(connection ? [connection] : []),
    ],
    initialPage,
    effect,
    menu,
  };
}

function ActionRows({ rows }: { rows: Array<SourceActionRow> }) {
  return (
    <Settings.List>
      {rows.map((row) => (
        <Settings.Item key={row.id} disabled={row.disabled}>
          <Settings.ItemDetails>
            <Settings.ItemTitle>{row.title}</Settings.ItemTitle>
            {row.description ? (
              <Settings.ItemDescription>
                {row.description}
              </Settings.ItemDescription>
            ) : null}
          </Settings.ItemDetails>
          <Settings.ItemControl className={styles.control}>
            {row.value ? (
              <span className={styles.value}>{row.value}</span>
            ) : null}
            {row.actions.map((action) => (
              <Button
                key={action.label}
                size="sm"
                variant={action.variant ?? "secondary"}
                disabled={row.disabled}
                aria-label={action.name}
                onClick={action.onClick}
              >
                {action.label}
              </Button>
            ))}
            {row.toggle ? (
              <Switch.Root
                aria-label={row.title}
                checked={row.toggle.checked}
                disabled={row.disabled}
                onCheckedChange={row.toggle.onCheckedChange}
              />
            ) : null}
          </Settings.ItemControl>
        </Settings.Item>
      ))}
    </Settings.List>
  );
}

function overviewPage(
  id: string,
  source: Source,
  model: CardModel,
  identity: SourceIdentity,
  imports?: ReadonlyArray<SourceImport>,
): SourceDetailPageDef {
  return {
    id: "overview",
    label: t("overviewPageLabel"),
    icon: <IconGauge />,
    bare: true,
    items: [
      t("savesLabel"),
      t("onDiskLabel"),
      t("successRateLabel"),
      t("recentSavesTitle"),
    ],
    content: (
      <SourceOverview
        id={id}
        source={source}
        model={model}
        identity={identity}
        imports={imports}
      />
    ),
  };
}

function organizePage(ownerId: string, ownerName: string): SourceDetailPageDef {
  return {
    id: "organize",
    label: t("organizePageLabel"),
    icon: <IconFolder />,
    group: "import",
    description: t("organizePageDescription"),
    items: [t("rulesTitle"), t("newRuleLabel")],
    content: (
      <Suspense fallback={null}>
        <OwnerRules key={ownerId} ownerId={ownerId} ownerName={ownerName} />
      </Suspense>
    ),
  };
}

function schedulePage(
  target: SourceTargetInput,
  sync: SourceFetchPrefs,
  rows: Array<SourceActionRow>,
  model: CardModel,
  onChanged: () => void,
): SourceDetailPageDef {
  return {
    id: "schedule",
    label: t("schedulePageLabel"),
    icon: <IconCalendar />,
    group: "fetching",
    description: fetchedLabel(model),
    items: [
      t("automaticFetchingTitle"),
      t("fetchIntervalTitle"),
      ...rows.map((row) => row.title),
    ],
    content: (
      <SourceSchedule
        key={target.id}
        target={target}
        sync={sync}
        onChanged={onChanged}
        actions={<ActionRows rows={rows} />}
      />
    ),
  };
}

function activityPage(id: string, source: Source): SourceDetailPageDef {
  return {
    id: "activity",
    label: t("activityPageLabel"),
    icon: <IconHistory />,
    group: "fetching",
    description: t("activityPageDescription"),
    content: <SourceActivity id={id} source={source} />,
  };
}

function GeneralPage({
  handle,
  source,
  avatarUrl,
  nickname,
  properties,
  actions,
  onNicknameSave,
}: Pick<
  SourceDetailsProps,
  "handle" | "source" | "avatarUrl" | "actions" | "onNicknameSave"
> & {
  nickname: string;
  properties: Array<SourceInspectorProperty>;
}) {
  const picture = source !== "local" && source !== "web";
  const downloads = DOWNLOAD_SOURCE_IDS.some((id) => id === source);
  return (
    <>
      {picture || onNicknameSave ? (
        <Settings.List>
          {picture ? (
            <Settings.Item>
              <Settings.ItemDetails>
                <Settings.ItemTitle>
                  {t("profilePictureTitle")}
                </Settings.ItemTitle>
              </Settings.ItemDetails>
              <Settings.ItemControl>
                <HeroAvatar
                  source={source}
                  avatarUrl={avatarUrl}
                  size={36}
                  badgeSize={14}
                />
              </Settings.ItemControl>
            </Settings.Item>
          ) : null}
          {onNicknameSave ? (
            <NicknameItem
              nickname={nickname}
              placeholder={handle ?? t("nicknamePlaceholder")}
              onSave={onNicknameSave}
            />
          ) : null}
        </Settings.List>
      ) : null}
      {actions && actions.profile.length > 0 ? (
        <Settings.Section>
          <Settings.SectionTitle>{actions.kind}</Settings.SectionTitle>
          <ActionRows rows={actions.profile} />
        </Settings.Section>
      ) : null}
      {properties.length > 0 ? (
        <Settings.Section>
          <Settings.SectionTitle>{t("propertiesTitle")}</Settings.SectionTitle>
          <ActionRows
            rows={properties.map((property) => ({
              id: property.label,
              title: property.label,
              value: property.value,
              actions: [],
            }))}
          />
        </Settings.Section>
      ) : null}
      {downloads ? (
        <Settings.Section>
          <Settings.SectionTitle>{t("downloadsTitle")}</Settings.SectionTitle>
          <Settings.List>
            <Settings.Item>
              <Settings.ItemDetails>
                <Settings.ItemTitle>
                  {t("mediaDownloadsTitle")}
                </Settings.ItemTitle>
                <Settings.ItemDescription>
                  {t("mediaDownloadsDescription", {
                    source: getSourceDef(source).label,
                  })}
                </Settings.ItemDescription>
              </Settings.ItemDetails>
              <Settings.ItemControl>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={t("openDownloadSettingsLabel", {
                    source: getSourceDef(source).label,
                  })}
                  onClick={() => openSettings(`sources-${source}`)}
                >
                  {t("openLabel")}
                </Button>
              </Settings.ItemControl>
            </Settings.Item>
          </Settings.List>
        </Settings.Section>
      ) : null}
    </>
  );
}

function NicknameItem({
  nickname,
  placeholder,
  onSave,
}: {
  nickname: string;
  placeholder: string;
  onSave: (value: string) => Promise<void>;
}) {
  const savedValue = useRef(nickname);
  const [status, setStatus] = useState<"idle" | "saving" | "error">("idle");
  useEffect(() => {
    savedValue.current = nickname;
  }, [nickname]);
  const save = async (next: string) => {
    if (next === savedValue.current) return;
    setStatus("saving");
    try {
      await onSave(next);
      savedValue.current = next;
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  };
  return (
    <Settings.Item>
      <Settings.ItemDetails>
        <Settings.ItemTitle>{t("nicknameTitle")}</Settings.ItemTitle>
        {status === "error" ? (
          <span className={styles["field-status"]} role="alert">
            {t("nicknameSaveFailedMessage")}
          </span>
        ) : (
          <Settings.ItemDescription>
            {t("nicknameDescription")}
          </Settings.ItemDescription>
        )}
      </Settings.ItemDetails>
      <Settings.ItemControl>
        <Input.Root className={styles.nickname}>
          <Input.Field
            aria-label={t("nicknameTitle")}
            aria-invalid={status === "error" || undefined}
            defaultValue={nickname}
            placeholder={placeholder}
            maxLength={255}
            disabled={status === "saving"}
            onChange={() => setStatus("idle")}
            onBlur={(event) => void save(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.currentTarget.blur();
              }
            }}
          />
        </Input.Root>
      </Settings.ItemControl>
    </Settings.Item>
  );
}
