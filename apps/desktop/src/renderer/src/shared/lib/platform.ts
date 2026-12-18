import { messages } from "@shared/i18n";
import { SHORTCUT_PLATFORM } from "@shared/shortcuts";

const t = messages("libraryMenus");

/** navigator.platform is stable for the process lifetime; resolve the reveal label once. */
export const REVEAL_LABEL: string = (() => {
  if (!globalThis.navigator) return t("revealInFinderLabel");
  const p = navigator.platform?.toLowerCase() ?? "";
  if (p.includes("win")) return t("revealInFileExplorerLabel");
  if (p.includes("linux")) return t("showInFileManagerLabel");
  return t("revealInFinderLabel");
})();

export const IS_MAC: boolean = SHORTCUT_PLATFORM === "mac";

/** The device noun used in settings copy. */
export const THIS_DEVICE: string = IS_MAC ? "this Mac" : "this computer";

export const FILE_MANAGER: string = IS_MAC
  ? t("fileManagerFinderName")
  : SHORTCUT_PLATFORM === "windows"
    ? t("fileManagerFileExplorerName")
    : t("fileManagerOtherName");

/** The native share sheet exists only on macOS; main rejects saves.share elsewhere. */
export function canShareOn(platformName: string): boolean {
  const p = platformName.toLowerCase();
  return !p.includes("win") && !p.includes("linux");
}

export const CAN_SHARE: boolean = canShareOn(
  globalThis.navigator?.platform ?? "",
);

type Platform = "mac" | "other";

let platform: Platform | null = null;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const cb of listeners) cb();
}

function _ensure(): void {
  if (platform !== null || pending) return;
  pending = window.pond.appInfo().then((info) => {
    platform = info.platform === "darwin" ? "mac" : "other";
    pending = null;
    emit();
  });
}
