import { messages } from "../../shared/i18n";
import type { AppMenuContext, AppMenuItem } from "./types";

const t = messages("appMenu");

/**
 * Electron fills in English for a role item with no label, whatever the system language, so every
 * visible role item names its label. Each English label is Electron's own default for that role.
 */
export function buildSettingsItem(context: AppMenuContext): AppMenuItem {
  return {
    label: t("appSettingsLabel"),
    accelerator: context.accelerator("app.settings"),
    registerAccelerator: false,
    click: context.navTo("/settings"),
  };
}

export function buildApplicationSections(
  context: AppMenuContext,
  settingsItem: AppMenuItem,
): Array<AppMenuItem> {
  if (!context.isMac) {
    return [];
  }

  const appName = context.appName;

  return [
    {
      label: appName,
      submenu: [
        {
          role: "about",
          label: t("appAboutLabel", { appName }),
        },
        { type: "separator" },
        {
          label: t("appCheckForUpdatesLabel"),
          click: context.sendMenuAction("updates.check"),
        },
        { type: "separator" },
        settingsItem,
        { type: "separator" },
        { role: "services", label: t("appServicesLabel") },
        { type: "separator" },
        { role: "hide", label: t("appHideLabel", { appName }) },
        { role: "hideOthers", label: t("appHideOthersLabel") },
        { role: "unhide", label: t("appShowAllLabel") },
        { type: "separator" },
        { role: "quit", label: t("appQuitLabel", { appName }) },
      ],
    },
  ];
}

export function buildWindowSection(context: AppMenuContext): AppMenuItem {
  return {
    label: t("windowMenuLabel"),
    submenu: [
      { role: "minimize", label: t("windowMinimizeLabel") },
      { role: "zoom", label: t("windowZoomLabel") },
      ...(!context.isMac
        ? ([
            { role: "close", label: t("windowCloseLabel") },
          ] satisfies Array<AppMenuItem>)
        : []),
      { type: "separator" },
      {
        label: t("windowLibraryWindowLabel"),
        click: context.openLibraryWindow,
      },
      ...(context.isMac
        ? ([
            { type: "separator" },
            { role: "front", label: t("windowBringAllToFrontLabel") },
          ] satisfies Array<AppMenuItem>)
        : []),
    ],
  };
}

export function buildDeveloperSections(
  context: AppMenuContext,
): Array<AppMenuItem> {
  if (context.isPackaged) {
    return [];
  }

  return [
    {
      label: t("developerMenuLabel"),
      submenu: [
        { role: "reload", label: t("developerReloadLabel") },
        { role: "forceReload", label: t("developerForceReloadLabel") },
        { role: "toggleDevTools", label: t("developerToggleDevToolsLabel") },
        { type: "separator" },
        {
          label: t("developerToggleReactScanLabel"),
          click: context.developer.toggleReactScan,
        },
      ],
    },
  ];
}

export function buildHelpSection(context: AppMenuContext): AppMenuItem {
  return {
    label: t("helpMenuLabel"),
    role: "help",
    submenu: [
      ...(!context.isMac
        ? ([
            {
              role: "about",
              label: t("appAboutLabel", { appName: context.appName }),
            },
            { type: "separator" },
          ] satisfies Array<AppMenuItem>)
        : []),
      {
        label: t("helpCenterLabel"),
        click: context.openExternalUrl(
          "https://github.com/raphaelsalaja/pond/wiki",
        ),
      },
      {
        label: t("helpKeyboardShortcutsLabel"),
        click: context.sendMenuAction("help.shortcuts"),
      },
      {
        label: t("helpWhatsNewLabel"),
        click: context.sendMenuAction("help.whats-new"),
      },
      { type: "separator" },
      {
        label: t("helpReportIssueLabel"),
        click: context.openExternalUrl(
          "https://github.com/raphaelsalaja/pond/issues",
        ),
      },
      {
        label: t("helpExportDebugReportLabel"),
        click: context.sendMenuAction("help.export-debug-report"),
      },
      {
        label: context.isMac
          ? t("helpShowLogsInFinderLabel")
          : t("helpShowLogsInFileExplorerLabel"),
        click: context.showLogs,
      },
      { type: "separator" },
      {
        label: t("helpResponsibleUseLabel"),
        click: context.openExternalUrl(
          "https://pond.raphaelsalaja.com/responsible-use",
        ),
      },
    ],
  };
}
