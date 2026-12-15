/** The custom panel is a macOS menu-bar surface first; an env escape hatch keeps the classic menu while it is being proven. */
export function trayPanelEnabled(
  platform: NodeJS.Platform,
  flag: string | undefined,
): boolean {
  return platform === "darwin" && flag !== "0" && flag !== "false";
}
