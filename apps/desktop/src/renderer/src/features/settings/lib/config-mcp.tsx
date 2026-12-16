import {
  defineCustomSection,
  group,
} from "@/features/settings/lib/engine-types";

export const mcpSection = defineCustomSection({
  title: "Model Context Protocol",
  description:
    "Choose what connected apps can do in your library and which tools your fish can use.",
  keywords: [
    "mcp",
    "model context protocol",
    "cursor",
    "stdio",
    "claude",
    "client",
    "mcp.json",
    "library",
    "access",
    "agents",
  ],
  groups: [
    group.plain({
      items: [
        {
          control: "custom",
          key: "access",
          title: "Access",
          keywords: [
            "search",
            "open",
            "actions",
            "export",
            "edit library",
            "save links",
            "write memory",
          ],
          render: () => null,
        },
        {
          control: "custom",
          key: "agents",
          title: "Clients",
          keywords: [
            "agents",
            "cursor",
            "claude",
            "codex",
            "gemini",
            "vscode",
            "connected",
          ],
          render: () => null,
        },
        {
          control: "custom",
          key: "fish-servers",
          title: "Tools for Fish",
          keywords: [
            "fish",
            "tools",
            "servers",
            "github",
            "linear",
            "stdio",
            "http",
          ],
          render: () => null,
        },
      ],
    }),
  ],
});
