import { libraryAccess } from "../../../shared/mcp-access";
import { libraryId } from "../../paths";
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

export async function mcpToolAllowed(group: McpAccessGroup): Promise<boolean> {
  try {
    const { agent } = await getPrefs();
    return group === "open"
      ? agent.mcpOpen
      : libraryAccess(agent, libraryId())[group];
  } catch {
    return false;
  }
}
