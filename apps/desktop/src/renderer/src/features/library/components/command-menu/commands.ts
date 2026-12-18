import {
  IconChatBubble,
  IconCircleInfo,
  IconClipboardArrowIn,
  IconCoffee,
  IconCompass,
  IconDownload,
  IconEye,
  IconFile,
  IconFolder,
  IconFolderBan,
  IconFolderOpen,
  IconHistory,
  IconInbox,
  IconLibrary,
  IconNodes3,
  IconNut,
  IconTag,
  IconTagSlash,
  IconTrashXmark,
  IconWindow,
  IconWindowDownload,
} from "@pond/icons";
import { DEFAULT_FISH_ID } from "@shared/fish-contracts";
import { messages } from "@shared/i18n";
import { fishPath } from "@/features/fish";
import { selectLibraryNav } from "@/features/library/components/folder-sidebar/navigation";
import {
  importClipboard,
  importEagle,
  importPaths,
  newFolder,
  newTag,
  runNewAction,
} from "@/features/library/components/new-menu/actions";
import { rediscover } from "@/features/library/state/rediscover";
import { resetFilters } from "@/features/library/state/view-store";
import { openSources, pickWatchedFolder } from "@/features/sources";
import { getAppHistory } from "@/shared/lib/app-router";
import { openSettings } from "@/shared/lib/open-settings";
import { fishIntroDialog } from "@/shared/state/fish-intro";
import { setupFlow } from "@/shared/state/setup";
import { supportDialog } from "@/shared/state/support";
import type { CommandSpec } from "./types";

const t = messages("commandMenu");

function navigateTo(path: string): void {
  getAppHistory()?.push(path);
}

export const COMMANDS: ReadonlyArray<CommandSpec> = [
  {
    id: "new-folder",
    group: t("createHeading"),
    label: t("newFolderLabel"),
    icon: IconFolder,
    keywords: "create collection organize directory",
    shortcut: "library.new-folder",
    run: () => {
      void newFolder();
    },
  },
  {
    id: "new-tag",
    group: t("createHeading"),
    label: t("newTagLabel"),
    icon: IconTag,
    keywords: "create label organize",
    shortcut: "library.new-tag",
    run: () => newTag("tag"),
  },
  {
    id: "new-tag-group",
    group: t("createHeading"),
    label: t("newTagGroupLabel"),
    icon: IconWindow,
    keywords: "create labels organize",
    shortcut: "library.new-tag-group",
    run: () => newTag("tag-group"),
  },
  {
    id: "new-source",
    group: t("createHeading"),
    label: t("newSourceLabel"),
    icon: IconNodes3,
    keywords: "connect watch folder add account",
    shortcut: "sources.new",
    run: () => openSources({ type: "new-source" }),
  },
  {
    id: "new-watch",
    group: t("createHeading"),
    label: t("newWatchLabel"),
    icon: IconEye,
    keywords: "source public account follow import watch",
    run: () => openSources({ type: "new-source" }),
  },
  {
    id: "watched-folder",
    group: t("createHeading"),
    label: t("newWatchedFolderLabel"),
    icon: IconFolderOpen,
    keywords: "auto import directory files copy local",
    run: () => void runNewAction(pickWatchedFolder),
  },
  {
    id: "import-files",
    group: t("importHeading"),
    label: t("importFilesLabel"),
    icon: IconFile,
    keywords: "image video audio pdf document media",
    shortcut: "library.import-files",
    run: () => void runNewAction(() => importPaths("files")),
  },
  {
    id: "import-folders",
    group: t("importHeading"),
    label: t("importFoldersLabel"),
    icon: IconFolderOpen,
    keywords: "directory files media",
    shortcut: "library.import-folders",
    run: () => void runNewAction(() => importPaths("folders")),
  },
  {
    id: "import-clipboard",
    group: t("importHeading"),
    label: t("importClipboardLabel"),
    icon: IconClipboardArrowIn,
    keywords: "paste image files",
    run: () => void runNewAction(importClipboard),
  },
  {
    id: "import-eagle",
    group: t("importHeading"),
    label: t("importEagleLabel"),
    icon: IconDownload,
    keywords: "migrate archive package",
    run: () => void runNewAction(importEagle),
  },
  {
    id: "library",
    group: t("navigateHeading"),
    label: t("libraryLabel"),
    detail: t("libraryDetail"),
    icon: IconLibrary,
    keywords: "home saves archive",
    shortcut: "nav.library",
    run: () => {
      resetFilters();
      selectLibraryNav({ kind: "all" });
    },
  },
  {
    id: "inbox",
    group: t("navigateHeading"),
    label: t("inboxLabel"),
    detail: t("inboxDetail"),
    icon: IconInbox,
    keywords: "review process triage snoozed",
    shortcut: "nav.inbox",
    run: () => selectLibraryNav({ kind: "inbox" }),
  },
  {
    id: "rediscover",
    group: t("navigateHeading"),
    label: t("rediscoverLabel"),
    detail: t("rediscoverDetail"),
    icon: IconHistory,
    keywords: "random shuffle old forgotten surprise resurface",
    run: () => void rediscover.show(),
  },
  {
    id: "uncategorized",
    group: t("navigateHeading"),
    label: t("uncategorizedLabel"),
    detail: t("uncategorizedDetail"),
    icon: IconFolderBan,
    keywords: "unfiled no folder",
    run: () => selectLibraryNav({ kind: "uncategorized" }),
  },
  {
    id: "untagged",
    group: t("navigateHeading"),
    label: t("untaggedLabel"),
    detail: t("untaggedDetail"),
    icon: IconTagSlash,
    keywords: "no tags labels",
    run: () => selectLibraryNav({ kind: "untagged" }),
  },
  {
    id: "sources",
    group: t("navigateHeading"),
    label: t("sourcesLabel"),
    detail: t("sourcesDetail"),
    icon: IconNodes3,
    keywords: "accounts connect watches",
    shortcut: "nav.sources",
    run: () => selectLibraryNav({ kind: "sources" }),
  },
  {
    id: "downloads",
    group: t("navigateHeading"),
    label: t("downloadsLabel"),
    detail: t("downloadsDetail"),
    icon: IconWindowDownload,
    keywords: "transfers queue",
    shortcut: "nav.downloads",
    run: () => selectLibraryNav({ kind: "downloads" }),
  },
  {
    id: "tags",
    group: t("navigateHeading"),
    label: t("tagsLabel"),
    detail: t("tagsDetail"),
    icon: IconTag,
    keywords: "labels organize",
    run: () => selectLibraryNav({ kind: "tags" }),
  },
  {
    id: "fish",
    group: t("navigateHeading"),
    label: t("fishLabel"),
    detail: t("fishDetail"),
    icon: IconChatBubble,
    keywords: "ask chat ai assistant",
    run: () => navigateTo(fishPath(DEFAULT_FISH_ID)),
  },
  {
    id: "trash",
    group: t("navigateHeading"),
    label: t("trashLabel"),
    detail: t("trashDetail"),
    icon: IconTrashXmark,
    keywords: "deleted bin",
    shortcut: "nav.trash",
    run: () => selectLibraryNav({ kind: "trash" }),
  },
  {
    id: "settings",
    group: t("appHeading"),
    label: t("settingsLabel"),
    detail: t("settingsDetail"),
    icon: IconNut,
    keywords: "preferences configuration",
    shortcut: "app.settings",
    run: () => openSettings(),
  },
  {
    id: "run-setup",
    group: t("appHeading"),
    label: t("runSetupLabel"),
    detail: t("runSetupDetail"),
    icon: IconCompass,
    keywords: "onboarding welcome guide tour setup",
    run: () => setupFlow.open("existing"),
  },
  {
    id: "about-fish",
    group: t("appHeading"),
    label: t("aboutFishLabel"),
    detail: t("aboutFishDetail"),
    icon: IconCircleInfo,
    keywords: "assistant chat ai help intro koi",
    run: () => fishIntroDialog.open(),
  },
  {
    id: "support",
    group: t("appHeading"),
    label: t("supportLabel"),
    detail: t("supportDetail"),
    icon: IconCoffee,
    keywords: "donate tip sponsor coffee github star",
    run: () => supportDialog.open(),
  },
];
