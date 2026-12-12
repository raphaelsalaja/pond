import { Button, Popover } from "@pond/ui";
import {
  hostSetupCommands,
  isMcpInstallHost,
  mcpHostConfigPath,
} from "@shared/mcp-hosts";
import type { McpHostDefinition } from "@shared/mcp-hosts";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";
import { CopyLine } from "../copy-line";
import { JsonBlock } from "../json-block";
import styles from "./styles.module.css";

const McpSnippetSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()),
  json: z.string().min(1),
});

/** The launch line and config block a host needs to start Pond's MCP server. */
export function mcpSnippetQuery(host: McpHostDefinition["id"]) {
  return {
    queryKey: ["mcp-snippet", host],
    queryFn: async () =>
      McpSnippetSchema.parse(
        await window.pond.query("agent.mcpSnippet", { host }),
      ),
    retry: false,
  };
}

/** Opens the host's own install flow, and says so with a toast when it can't. */
export async function addPondToHost(host: McpHostDefinition): Promise<void> {
  if (!isMcpInstallHost(host.id)) return;
  let description: string;
  try {
    const result = await window.pond.query("agent.openMcpInstall", {
      id: host.id,
    });
    if (result.ok) return;
    description = result.error;
  } catch (error) {
    description = errorCopy(
      error,
      "Pond couldn't open the install link. Copy the config instead.",
    );
  }
  notify({
    id: `mcp-install-${host.id}`,
    title: `Couldn't Add Pond to ${host.name}`,
    description,
  });
}

export function HostPopover({ host }: { host: McpHostDefinition }) {
  const snippet = useQuery(mcpSnippetQuery(host.id));
  const commands = snippet.data
    ? hostSetupCommands(host.id, snippet.data.command, snippet.data.args)
    : [];
  const json = snippet.data?.json ?? "";
  /** OpenCode users get the launch line and the mergeable config both. */
  const showMerge = commands.length === 0 || host.id === "opencode";
  const installable = isMcpInstallHost(host.id) ? host.id : null;
  const configPath = mcpHostConfigPath(
    host,
    globalThis.navigator?.platform ?? "",
  );

  return (
    <Popover.Root>
      <Popover.Trigger
        render={
          <Button
            size="sm"
            variant="secondary"
            aria-label={`Set Up ${host.name}`}
          />
        }
      >
        Set Up
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="left" align="start" sideOffset={8}>
          <Popover.Popup className={styles.popup}>
            <Popover.Title className={styles.title}>{host.name}</Popover.Title>
            <p className={styles.lead}>The agent can search and read saves.</p>
            {installable ? (
              <Button size="sm" onClick={() => void addPondToHost(host)}>
                {host.addLabel}
              </Button>
            ) : null}
            {commands.map((command) => (
              <CopyLine
                key={command.label}
                label={command.label}
                value={command.value}
              />
            ))}
            {showMerge ? (
              <>
                <p className={styles.merge}>
                  {installable
                    ? `Or merge into ${configPath}:`
                    : `Merge into ${configPath}:`}
                </p>
                <JsonBlock json={json} />
              </>
            ) : null}
            <p className={styles.lead}>{host.hint}</p>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
