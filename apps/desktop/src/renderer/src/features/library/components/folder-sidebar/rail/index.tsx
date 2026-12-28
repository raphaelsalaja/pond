import {
  IconCanvas,
  IconInbox,
  IconLibrary,
  IconMap,
  IconNodes3,
  IconTag,
  IconWindowDownload,
} from "@pond/icons";
import { ToggleGroup, Tooltip } from "@pond/ui";
import { FISH_COLORS, FISH_SPECIES } from "@shared/fish-contracts";
import { messages } from "@shared/i18n";
import { QueueSummarySchema } from "@shared/queue-contracts";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { FishMark, useFishList } from "@/features/fish";
import { WorkspaceMenu } from "@/features/library/components/workspace-menu";
import { useSidebarCounts } from "@/features/library/hooks/use-sidebar-counts";
import { useInboxSignal } from "@/features/notifications";
import { SidebarCustomizationDialog, UpdateButton } from "@/features/settings";
import { SpecContextMenu } from "@/shared/components/spec-context-menu";
import { preloadWhenIdle } from "@/shared/lib/lazy-with-preload";
import { openExplore } from "@/shared/lib/open-explore";
import type { ShortcutId } from "@/shared/lib/shortcuts";
import { usePrefs } from "@/shared/state/prefs";
import { preloadLibraryNav, selectLibraryNav } from "../navigation";
import { HelpMenu } from "./help-menu";
import { Item } from "./item";
import { railMenuItems } from "./menu";
import { WhatsNewButton } from "./whats-new-button";
import styles from "./styles.module.css";

const t = messages("library");

export type RailSection = "library" | "fish" | "canvases";
export type RailPage = "inbox" | "tags" | "sources" | "downloads";
/** Explore is a page of its own, not a section with a panel. */
export type RailItem = RailSection | RailPage | "explore";

const SECTIONS: Array<RailSection> = ["fish", "library", "canvases"];
const PAGES: Array<RailPage> = ["inbox", "tags", "sources", "downloads"];

const LABELS = {
  library: t("railLibraryLabel"),
  fish: t("railFishLabel"),
  canvases: t("railCanvasesLabel"),
  explore: t("railExploreLabel"),
  inbox: t("railInboxLabel"),
  tags: t("railTagsLabel"),
  sources: t("railSourcesLabel"),
  downloads: t("railDownloadsLabel"),
} satisfies Record<RailItem, string>;

const SHORTCUTS = new Map<RailItem, ShortcutId>([
  ["library", "nav.library"],
  ["fish", "nav.fish"],
  ["canvases", "nav.canvases"],
  ["inbox", "nav.inbox"],
  ["sources", "nav.sources"],
  ["downloads", "nav.downloads"],
]);

export function isRailPage(kind: string): kind is RailPage {
  return PAGES.some((page) => page === kind);
}

interface RailProps {
  value: RailItem | null;
  sections: ReadonlyArray<RailSection>;
  onSectionChange: (section: RailSection) => void;
}

function LeadFish({ active }: { active: boolean }) {
  const lead = useFishList()[0];
  return (
    <FishMark
      className={active ? undefined : styles["fish-muted"]}
      color={lead?.color ?? FISH_COLORS[0]}
      species={lead?.species ?? FISH_SPECIES[0]}
    />
  );
}

function icon(item: RailItem, active: boolean): ReactNode {
  switch (item) {
    case "library":
      return <IconLibrary />;
    case "fish":
      return <LeadFish active={active} />;
    case "canvases":
      return <IconCanvas />;
    case "explore":
      return <IconMap />;
    case "inbox":
      return <IconInbox />;
    case "tags":
      return <IconTag />;
    case "sources":
      return <IconNodes3 />;
    case "downloads":
      return <IconWindowDownload />;
  }
}

export function Rail({ value, sections, onSectionChange }: RailProps) {
  const [sidebar, patch] = usePrefs("sidebar");
  const [customizing, setCustomizing] = useState(false);
  /** The dialog mounts closed when a menu first opens, so its entry transition still runs. */
  const [dialogMounted, setDialogMounted] = useState(false);
  const menu = (item?: RailItem) => () =>
    railMenuItems({
      item,
      labels: LABELS,
      sidebar,
      patch: (next) => void patch(next),
      customize: () => {
        setDialogMounted(true);
        setCustomizing(true);
      },
    });
  const counts = useSidebarCounts();
  const inbox = useInboxSignal();
  const queueSummary = useQuery({
    queryKey: ["queue.summary"],
    queryFn: async () =>
      QueueSummarySchema.parse(await window.pond.query("queue.summary", {})),
    refetchInterval: 2000,
    enabled: sidebar.destinations.downloads,
  });
  const badges = new Map<RailPage, number | undefined>([
    ["inbox", counts.inbox + inbox.priority],
    ["downloads", queueSummary.data?.actionable],
  ]);
  const queue = queueSummary.data;
  /** A queue the user paused keeps the count's own dot; pausing isn't a problem to fix. */
  const downloadsStuck =
    queue !== undefined && queue.stuck > 0 && queue.progressing === 0;
  const dots = new Map<RailPage, "live" | "negative" | undefined>([
    [
      "inbox",
      inbox.attention ? "negative" : inbox.working ? "live" : undefined,
    ],
    ["downloads", downloadsStuck ? "negative" : undefined],
  ]);
  useEffect(
    () =>
      preloadWhenIdle(
        ...PAGES.map((kind) => () => preloadLibraryNav({ kind })),
      ),
    [],
  );

  function page(kind: RailPage) {
    return (
      <Item
        key={kind}
        value={kind}
        label={LABELS[kind]}
        icon={icon(kind, value === kind)}
        shortcut={SHORTCUTS.get(kind)}
        count={badges.get(kind)}
        dot={dots.get(kind)}
        current={value === kind}
        menu={menu(kind)}
        onSelect={() => selectLibraryNav({ kind })}
      />
    );
  }

  return (
    <nav className={styles.rail} aria-label={t("railSectionsLabel")}>
      <Tooltip.Group>
        <WorkspaceMenu />
        <hr className={styles.divider} />
        <SpecContextMenu buildItems={menu()}>
          <ToggleGroup
            className={styles.items}
            variant="rail"
            orientation="vertical"
            aria-label={t("railSectionLabel")}
            value={value ? [value] : []}
          >
            {SECTIONS.flatMap((section) =>
              sections.includes(section)
                ? [
                    <Item
                      key={section}
                      value={section}
                      label={LABELS[section]}
                      icon={icon(section, value === section)}
                      shortcut={SHORTCUTS.get(section)}
                      menu={menu(section)}
                      onSelect={() => onSectionChange(section)}
                    />,
                  ]
                : [],
            )}
            {sidebar.sections.explore ? (
              <Item
                value="explore"
                label={LABELS.explore}
                icon={icon("explore", value === "explore")}
                current={value === "explore"}
                menu={menu("explore")}
                onSelect={() => openExplore()}
              />
            ) : null}
            {PAGES.flatMap((kind) =>
              sidebar.destinations[kind] ? [page(kind)] : [],
            )}
            <span className={styles.spacer} aria-hidden />
            <UpdateButton />
            <WhatsNewButton />
          </ToggleGroup>
        </SpecContextMenu>
        <HelpMenu />
      </Tooltip.Group>
      {dialogMounted ? (
        <SidebarCustomizationDialog
          open={customizing}
          onOpenChange={setCustomizing}
        />
      ) : null}
    </nav>
  );
}
