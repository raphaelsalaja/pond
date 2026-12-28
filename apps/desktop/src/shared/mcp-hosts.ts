export const MCP_HOST_IDS = [
  "claude-code",
  "cursor",
  "codex",
  "gemini-cli",
  "grok-build",
  "opencode",
  "claude-desktop",
  "vscode",
  "other",
] as const;

export type McpHostId = (typeof MCP_HOST_IDS)[number];

export const MCP_DETECTED_CLIENTS = ["cursor", "claude-desktop"] as const;

export type McpDetectedClient = (typeof MCP_DETECTED_CLIENTS)[number];

export interface McpClientStatus {
  id: McpDetectedClient;
  installed: boolean;
  /** Whether the client's config already lists a Pond server. */
  connected: boolean;
}

export const MCP_INSTALL_HOSTS = [
  "cursor",
  "vscode",
  "claude-desktop",
] as const;

export type McpInstallHost = (typeof MCP_INSTALL_HOSTS)[number];

export interface McpHostDefinition {
  id: McpHostId;
  name: string;
  featured: boolean;
  configPath: string;
  windowsConfigPath?: string;
  hint: string;
  addLabel: string;
}

export const MCP_HOST_CATALOG: ReadonlyArray<McpHostDefinition> = [
  {
    id: "claude-code",
    name: "Claude Code",
    featured: true,
    configPath: "~/.claude.json",
    hint: "Claude Code lists Pond after this command succeeds.",
    addLabel: "Add to Claude Code",
  },
  {
    id: "cursor",
    name: "Cursor",
    featured: true,
    configPath: "~/.cursor/mcp.json",
    hint: "Cursor Settings, MCP shows a green dot when Pond is connected.",
    addLabel: "Add to Cursor",
  },
  {
    id: "codex",
    name: "OpenAI Codex",
    featured: true,
    configPath: "~/.codex/config.toml",
    hint: "Codex lists Pond after this command succeeds.",
    addLabel: "Add to Codex",
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    featured: true,
    configPath: "~/.gemini/settings.json",
    hint: "Gemini CLI lists Pond after this command succeeds.",
    addLabel: "Add to Gemini CLI",
  },
  {
    id: "grok-build",
    name: "Grok Build",
    featured: false,
    configPath: "~/.grok/config.toml",
    hint: "Grok Build lists Pond after this command succeeds.",
    addLabel: "Add to Grok Build",
  },
  {
    id: "opencode",
    name: "OpenCode",
    featured: false,
    configPath: "~/.config/opencode/opencode.json",
    hint: "OpenCode spawns command, so the launch line, including --mcp, is the command.",
    addLabel: "Add to OpenCode",
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    featured: false,
    configPath:
      "~/Library/Application Support/Claude/claude_desktop_config.json",
    windowsConfigPath: String.raw`%APPDATA%\Claude\claude_desktop_config.json`,
    hint: "Claude Desktop opens an install window. Settings, Extensions lists Pond once it's installed.",
    addLabel: "Add to Claude Desktop",
  },
  {
    id: "vscode",
    name: "VS Code",
    featured: false,
    configPath: "~/Library/Application Support/Code/User/mcp.json",
    windowsConfigPath: String.raw`%APPDATA%\Code\User\mcp.json`,
    hint: "VS Code MCP shows Pond when connected.",
    addLabel: "Add to VS Code",
  },
  {
    id: "other",
    name: "Other",
    featured: false,
    configPath: "your MCP client config",
    hint: "Merge this block into the client that should search this library.",
    addLabel: "Copy Config",
  },
];

export function mcpHostConfigPath(
  host: McpHostDefinition,
  platform: string,
): string {
  return platform.toLowerCase().includes("win")
    ? (host.windowsConfigPath ?? host.configPath)
    : host.configPath;
}

export interface McpSetupCommand {
  label: string;
  value: string;
}

function shellToken(value: string): string {
  return /[\s"']/.test(value)
    ? `"${value.replaceAll('"', String.raw`\"`)}"`
    : value;
}

export function pondLaunchLine(command: string, args: Array<string>): string {
  return [command, ...args].map(shellToken).join(" ");
}

export function hostSetupCommands(
  id: McpHostId,
  command: string,
  args: Array<string>,
): Array<McpSetupCommand> {
  const launch = pondLaunchLine(command, args);
  if (id === "claude-code") {
    return [
      {
        label:
          "Run in any terminal. --scope user makes it available in every project:",
        value: `claude mcp add --scope user pond -- ${launch}`,
      },
      { label: "Verify:", value: "claude mcp get pond" },
    ];
  }
  if (id === "codex") {
    return [
      {
        label: "Run in any terminal:",
        value: `codex mcp add pond -- ${launch}`,
      },
      { label: "Verify:", value: "codex mcp get pond" },
    ];
  }
  if (id === "gemini-cli") {
    return [
      {
        label: "Run in any terminal. -s user applies in every project:",
        value: `gemini mcp add -s user pond ${launch}`,
      },
      { label: "Verify:", value: "gemini mcp list" },
    ];
  }
  if (id === "grok-build") {
    return [
      {
        label: "Run in any terminal. --scope user applies in every project:",
        value: `grok mcp add --scope user pond -- ${launch}`,
      },
      { label: "Verify:", value: "grok mcp list" },
    ];
  }
  if (id === "opencode") {
    return [
      {
        label: "Run in any terminal. OpenCode reads the command after --:",
        value: `opencode mcp add pond -- ${launch}`,
      },
      { label: "Verify:", value: "opencode mcp list" },
    ];
  }
  return [];
}

export function isMcpInstallHost(id: McpHostId): id is McpInstallHost {
  return MCP_INSTALL_HOSTS.some((host) => host === id);
}
