import { SOURCES } from "@pond/schema/source-ids";
import { EXTERNAL_SOURCE_IDS, sourceLabel } from "@pond/schema/sources";
import { isWatchableSource } from "@pond/schema/watches";
import { messages } from "../../shared/i18n";
import { watchSourceName } from "../../shared/watch-source";
import { fileMenuDuplicatesLabels } from "../file-menu";
import { libraryMenuLabels } from "../library-menu";
import { sourcesSubmenu } from "../sources-menu";
import type { AppMenuContext, AppMenuItem } from "./types";

const t = messages("appMenu");

export function buildLibrarySection(context: AppMenuContext): AppMenuItem {
  const { accelerator, sendMenuAction } = context;
  const libraryLabels = libraryMenuLabels(context.isMac);
  const duplicatesLabels = fileMenuDuplicatesLabels();

  return {
    label: t("libraryMenuLabel"),
    submenu: [
      {
        label: libraryLabels[0],
        click: sendMenuAction("library.new"),
      },
      {
        label: libraryLabels[1],
        click: sendMenuAction("library.open"),
      },
      {
        label: libraryLabels[2],
        click: context.connectToServer,
      },
      { type: "separator" },
      {
        label: libraryLabels[3],
        click: context.revealLibrary,
      },
      {
        label: libraryLabels[4],
        click: sendMenuAction("library.move"),
      },
      { type: "separator" },
      {
        label: t("librarySyncLabel"),
        submenu: sourcesSubmenu({ accelerator, sendMenuAction }),
      },
      {
        label: t("libraryNewSourceLabel"),
        submenu: EXTERNAL_SOURCE_IDS.map((source) => ({
          label: sourceLabel(source),
          click: sendMenuAction(`library.connect-${source}`),
        })),
      },
      {
        label: t("libraryNewWatchLabel"),
        submenu: SOURCES.filter(isWatchableSource).map((source) => ({
          label: watchSourceName(source),
          click: sendMenuAction(`library.watch-${source}`),
        })),
      },
      { type: "separator" },
      {
        label: t("libraryFindDuplicatesLabel"),
        submenu: [
          {
            label: duplicatesLabels[0],
            click: sendMenuAction("library.find-duplicates-all"),
          },
          {
            label: duplicatesLabels[1],
            click: sendMenuAction("library.find-duplicates-list"),
          },
          {
            label: duplicatesLabels[2],
            click: sendMenuAction("library.find-duplicates-selected"),
          },
        ],
      },
      {
        label: libraryLabels[5],
        accelerator: accelerator("library.rescan"),
        registerAccelerator: false,
        click: context.rescanLibrary,
      },
      {
        label: libraryLabels[6],
        click: context.reloadLibrary,
      },
      {
        label: libraryLabels[7],
        click: context.verifyLibrary,
      },
      { type: "separator" },
      {
        label: libraryLabels[8],
        click: sendMenuAction("library.backup"),
      },
      {
        label: libraryLabels[9],
        click: sendMenuAction("library.restore"),
      },
      {
        label: libraryLabels[10],
        click: sendMenuAction("library.merge"),
      },
      { type: "separator" },
      {
        label: libraryLabels[11],
        accelerator: accelerator("trash.empty"),
        registerAccelerator: false,
        click: sendMenuAction("trash.empty"),
      },
      {
        label: libraryLabels[12],
        click: sendMenuAction("trash.restore-all"),
      },
    ],
  };
}
