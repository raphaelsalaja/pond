import {
  CheckNowRow,
  WhatsNewRow,
} from "@/features/settings/components/sections/general";
import { NotificationPreferences } from "@/features/settings/components/sections/general/feedback";
import { LocalApiTokenRow } from "@/features/settings/components/sections/general/local-api-token";
import {
  MarkdownDefaultAppRow,
  MarkdownQuickLookRow,
} from "@/features/settings/components/sections/general/markdown-files";
import { SidebarPreferences } from "@/features/settings/components/sections/general/sidebar";
import { SystemPreferences } from "@/features/settings/components/sections/general/system-preferences";
import {
  defineCustomSection,
  group,
} from "@/features/settings/lib/engine-types";

import { messages } from "@shared/i18n";
import { SHORTCUT_PLATFORM } from "@/shared/lib/shortcuts";
import { notify } from "@/shared/lib/toast";

const t = messages("settingsGeneral");

const IS_MAC = SHORTCUT_PLATFORM === "mac";
const IS_WINDOWS = SHORTCUT_PLATFORM === "windows";

function applyFailed(): void {
  notify({
    id: "settings-apply-error",
    title: t("applyFailedTitle"),
    description: t("applyFailedDescription"),
  });
}

function runApply(
  channel:
    | "quickCapture.applyPrefs"
    | "system.applyPrefs"
    | "window.applyPrefs"
    | "updates.applyPrefs",
): void {
  /** Main reports a failed apply as a result, not a rejection. */
  void window.pond.query(channel, {}).then((result) => {
    if (!result.ok) applyFailed();
  }, applyFailed);
}

export const generalSection = defineCustomSection({
  title: t("sectionTitle"),
  description: IS_WINDOWS
    ? t("sectionDescriptionNotificationArea")
    : t("sectionDescriptionMenuBar"),
  groups: [
    group.prefs("system", {
      title: t("languageGroupTitle"),
      items: [
        {
          control: "select",
          key: "language",
          title: t("languageTitle"),
          description: t("languageDescription"),
          keywords: [
            "language",
            "locale",
            "translation",
            "Chinese",
            "中文",
            "Korean",
            "한국어",
          ],
          /** Each language keeps its own name, so a reader can find theirs in any interface language. */
          options: [
            { value: "system", label: t("languageSystemLabel") },
            { value: "en", label: "English" },
            { value: "zh-CN", label: "简体中文" },
            { value: "ko", label: "한국어" },
          ],
        },
      ],
    }),
    group.prefs("window", {
      title: t("startupGroupTitle"),
      items: [
        {
          control: "select",
          key: "startupPage",
          title: t("startupPageTitle"),
          description: t("startupPageDescription"),
          options: [
            { value: "continue", label: t("startupLastScreenLabel") },
            { value: "library", label: t("startupLibraryLabel") },
            { value: "sources", label: t("startupSourcesLabel") },
            { value: "trash", label: t("startupTrashLabel") },
            { value: "settings", label: t("startupSettingsLabel") },
          ],
        },
        {
          control: "switch",
          key: "launchAtLogin",
          title: t("launchAtLoginTitle"),
          description: t("launchAtLoginDescription"),
          prefsKey: "quickCapture",
          apply: () => runApply("quickCapture.applyPrefs"),
        },
        {
          control: "switch",
          key: "launchHidden",
          title: t("launchHiddenTitle"),
          description: t("launchHiddenDescription"),
          apply: () => runApply("window.applyPrefs"),
        },
      ],
    }),
    group.prefs("system", {
      title: t("systemGroupTitle"),
      items: [
        {
          control: "select",
          key: "proxyMode",
          title: t("proxyTitle"),
          description: t("proxyDescription"),
          options: [
            { value: "system", label: t("proxySystemLabel") },
            { value: "direct", label: t("proxyDirectLabel") },
            { value: "manual", label: t("proxyManualLabel") },
          ],
          apply: () => runApply("system.applyPrefs"),
        },
        {
          control: "custom",
          key: "proxy-url",
          title: t("manualProxyTitle"),
          visible: (v) => v.proxyMode === "manual",
          render: () => <SystemPreferences />,
        },
        {
          control: "switch",
          key: "hardwareAcceleration",
          title: t("hardwareAccelerationTitle"),
          description: t("hardwareAccelerationDescription"),
          apply: () => runApply("system.applyPrefs"),
        },
        {
          control: "select",
          key: "dockVisibility",
          title: t("dockVisibilityTitle"),
          description: t("dockVisibilityDescription"),
          visible: () => IS_MAC,
          options: [
            { value: "automatic", label: t("dockAutomaticLabel") },
            { value: "always", label: t("dockAlwaysLabel") },
          ],
          apply: () => runApply("system.applyPrefs"),
        },
        {
          control: "custom",
          key: "markdown-default-app",
          title: t("markdownDefaultAppTitle"),
          visible: () => IS_MAC,
          render: () => <MarkdownDefaultAppRow />,
        },
        {
          control: "custom",
          key: "markdown-quick-look",
          title: t("markdownQuickLookTitle"),
          visible: () => IS_MAC,
          render: () => <MarkdownQuickLookRow />,
        },
      ],
    }),
    group.prefs("window", {
      title: t("windowGroupTitle"),
      items: [
        {
          control: "switch",
          key: "restorePosition",
          title: t("restorePositionTitle"),
          description: t("restorePositionDescription"),
          apply: () => runApply("window.applyPrefs"),
        },
        {
          control: "switch",
          key: "closeToTray",
          title: t("closeToTrayTitle"),
          description: t("closeToTrayDescription"),
          apply: () => runApply("window.applyPrefs"),
        },
        {
          control: "range",
          key: "interfaceZoom",
          title: t("interfaceZoomTitle"),
          description: t("interfaceZoomDescription"),
          min: 50,
          max: 200,
          step: 5,
          suffix: "%",
        },
      ],
    }),
    group.plain({
      items: [
        {
          control: "custom",
          key: "sidebar",
          title: t("sidebarTitle"),
          keywords: ["destinations", "counts", "double-click"],
          standalone: true,
          render: () => <SidebarPreferences />,
        },
      ],
    }),
    group.prefs("tagPicker", {
      title: t("tagPickerGroupTitle"),
      items: [
        {
          control: "select",
          key: "layout",
          title: t("tagLayoutTitle"),
          description: t("tagLayoutDescription"),
          options: [
            { value: "list", label: t("tagLayoutListLabel") },
            { value: "grid", label: t("tagLayoutGridLabel") },
          ],
        },
        {
          control: "select",
          key: "gridSize",
          title: t("tagGridSizeTitle"),
          visible: (v) => v.layout === "grid",
          description: t("tagGridSizeDescription"),
          options: [
            { value: "sm", label: t("sizeSmallLabel") },
            { value: "md", label: t("sizeMediumLabel") },
            { value: "lg", label: t("sizeLargeLabel") },
          ],
        },
        {
          control: "switch",
          key: "showStarred",
          title: t("starredTagsTitle"),
          visible: (v) => v.layout === "grid",
          description: t("starredTagsDescription"),
        },
        {
          control: "switch",
          key: "showRecently",
          title: t("recentTagsTitle"),
          visible: (v) => v.layout === "grid",
          description: t("recentTagsDescription"),
        },
        {
          control: "switch",
          key: "showRecommended",
          title: t("recommendedTagsTitle"),
          description: t("recommendedTagsDescription"),
        },
        {
          control: "switch",
          key: "showCounts",
          title: t("tagCountsTitle"),
          description: t("tagCountsDescription"),
        },
        {
          control: "switch",
          key: "pinned",
          title: t("keepTagPickerOpenTitle"),
          description: t("keepTagPickerOpenDescription"),
        },
      ],
    }),
    group.plain({
      title: t("notificationsTitle"),
      items: [
        {
          control: "custom",
          key: "notifications",
          title: t("notificationsTitle"),
          keywords: ["alerts", "extension", "auto import"],
          standalone: true,
          render: () => <NotificationPreferences />,
        },
      ],
    }),
    group.prefs("quickCapture", {
      title: IS_WINDOWS
        ? t("notificationAreaGroupTitle")
        : t("menuBarGroupTitle"),
      items: [
        {
          control: "switch",
          key: "menuBarIcon",
          title: IS_WINDOWS
            ? t("notificationAreaIconTitle")
            : t("menuBarIconTitle"),
          description: IS_WINDOWS
            ? t("notificationAreaIconDescription")
            : t("menuBarIconDescription"),
          apply: () => runApply("quickCapture.applyPrefs"),
        },
        {
          control: "select",
          key: "menuBarDotSize",
          title: t("activityDotTitle"),
          description: t("activityDotDescription"),
          keywords: ["indicator", "badge", "running", "saving"],
          visible: () => IS_MAC,
          options: [
            { value: "small", label: t("sizeSmallLabel") },
            { value: "medium", label: t("sizeMediumLabel") },
            { value: "large", label: t("sizeLargeLabel") },
          ],
          apply: () => runApply("quickCapture.applyPrefs"),
        },
      ],
    }),
    group.plain({
      title: t("integrationsGroupTitle"),
      visible: () => IS_MAC,
      items: [
        {
          control: "custom",
          key: "localApiToken",
          title: t("localApiTokenTitle"),
          keywords: ["local API", "token", "scripts"],
          render: () => <LocalApiTokenRow />,
        },
      ],
    }),
    group.prefs("updates", {
      title: t("updatesGroupTitle"),
      items: [
        {
          control: "switch",
          key: "autoInstall",
          title: t("automaticUpdatesTitle"),
          description: t("automaticUpdatesDescription"),
          apply: () => runApply("updates.applyPrefs"),
        },
        {
          control: "custom",
          key: "check-now",
          title: t("checkForUpdatesTitle"),
          render: () => <CheckNowRow />,
        },
        {
          control: "custom",
          key: "whats-new",
          title: t("whatsNewTitle"),
          keywords: ["changelog", "release notes", "version"],
          render: () => <WhatsNewRow />,
        },
      ],
    }),
  ],
});
