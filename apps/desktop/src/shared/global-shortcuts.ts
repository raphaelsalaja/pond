import { messages } from "./i18n";

const t = messages("shortcuts");

/** Labels are getters so the main process reads them in the language active when it builds a menu. */
export const LAYOUT_CYCLE_SHORTCUT = {
  keys: "Mod+Shift+L",
  get label() {
    return t("viewLayoutCycleLabel");
  },
  group: "View",
} as const;

export const GLOBAL_SHORTCUTS = {
  "app.summon": {
    keys: "Mod+Shift+L",
    get label() {
      return t("appSummonLabel");
    },
    group: "Global",
  },
  /** Ships unbound: any default chord would take keys from every other app until you choose one. */
  "app.file-ring": {
    get label() {
      return t("appFileRingLabel");
    },
    group: "Global",
  },
  /** Ships unbound for the same reason as the File To ring. */
  "app.quick-capture": {
    get label() {
      return t("appQuickCaptureLabel");
    },
    group: "Global",
  },
} as const;

export type GlobalShortcutId = keyof typeof GLOBAL_SHORTCUTS;

export function defaultGlobalKeys(id: GlobalShortcutId): string | undefined {
  const shortcut = GLOBAL_SHORTCUTS[id];
  return "keys" in shortcut ? shortcut.keys : undefined;
}

export interface GlobalShortcutStatus {
  enabled: boolean;
  errors: Array<string>;
}
