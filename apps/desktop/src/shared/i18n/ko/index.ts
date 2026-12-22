import type { CatalogTranslation } from "../types";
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

export const ko = {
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
} as const satisfies CatalogTranslation;
