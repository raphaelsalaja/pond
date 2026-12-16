import type { Prefs } from "@pond/schema";
import { getPrefs } from "../prefs";

export type McpAccessGroup = "search" | "open" | "export" | "remember" | "edit";

export const MCP_ACCESS_OFF = {
  search:
    "Search Saves is off. Turn it on in Pond Settings, Model Context Protocol.",
  open: "Open in Pond is off. Turn it on in Pond Settings, Model Context Protocol.",
  export:
    "Export Files is off. Turn it on in Pond Settings, Model Context Protocol.",
  remember:
    "Write Memory is off. Ask the person to turn it on in Pond Settings, Model Context Protocol.",
  edit: "Edit Library is off. Ask the person to turn it on in Pond Settings, Model Context Protocol.",
} satisfies Record<McpAccessGroup, string>;

export function mcpAccessAllowed(prefs: Prefs, group: McpAccessGroup): boolean {
  if (group === "search") return prefs.agent.mcpSearch;
  if (group === "open") return prefs.agent.mcpOpen;
  if (group === "remember") return prefs.agent.mcpRemember;
  if (group === "edit") return prefs.agent.mcpEdit;
  return prefs.agent.mcpExport;
}

export async function mcpToolAllowed(group: McpAccessGroup): Promise<boolean> {
  try {
    return mcpAccessAllowed(await getPrefs(), group);
  } catch {
    /** Unreadable settings keep reads working, but never let an agent write memory or edit the Library. */
    return group !== "remember" && group !== "edit";
  }
}
