import { appMenu } from "./app-menu";
import { commandMenu } from "./command-menu";
import { dialogs } from "./dialogs";
import { filters } from "./filters";
import { library } from "./library";
import { libraryMenus } from "./library-menus";
import { onboarding } from "./onboarding";
import { saveDetails } from "./save-details";
import { saveMenu } from "./save-menu";
import { search } from "./search";
import { settings } from "./settings";
import { settingsGeneral } from "./settings-general";
import { shortcuts } from "./shortcuts";
import { sources } from "./sources";

/** English is the source text. Every other language translates these areas and falls back to them. */
export const en = {
  appMenu,
  commandMenu,
  dialogs,
  filters,
  library,
  libraryMenus,
  onboarding,
  saveDetails,
  saveMenu,
  search,
  settings,
  settingsGeneral,
  shortcuts,
  sources,
} as const;
