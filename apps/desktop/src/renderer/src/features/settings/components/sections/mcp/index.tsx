import { IconCopy, IconPlus } from "@pond/icons";
import type { Prefs } from "@pond/schema";
import { Button, Settings, Switch } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { libraryAccess } from "@shared/mcp-access";
import type { LibraryAccess } from "@shared/mcp-access";
import { isMcpInstallHost, MCP_HOST_CATALOG } from "@shared/mcp-hosts";
import type { McpClientStatus, McpHostDefinition } from "@shared/mcp-hosts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { mcpSection } from "@/features/settings/lib/config-mcp";
import { SpecMoreMenu } from "@/shared/components/spec-context-menu";
import { errorCopy } from "@/shared/lib/error-copy";
import { formatPlural } from "@/shared/lib/format";
import { notify } from "@/shared/lib/toast";
import { usePrefs } from "@/shared/state/prefs";
import { StatusCard } from "../status-card";
import { copySetupText } from "./copy-text";
import { FishServersSection } from "./fish-servers";
import { addPondToHost, HostPopover, mcpSnippetQuery } from "./host-popover";

const ACCESS = [
  {
    key: "search",
    title: "Search Saves",
    verb: "search",
    description: "Let connected apps search and read your saves and folders.",
  },
  {
    key: "open",
    title: "Open in Pond",
    verb: "open",
    description:
      "Let connected apps open a save or filter your library in Pond. Applies to all libraries.",
  },
  {
    key: "export",
    title: "Export Files",
    verb: "export",
    description:
      "Let connected apps export converted copies and compress images.",
  },
  {
    key: "remember",
    title: "Write Memory",
    verb: "write memory",
    description: "Let connected apps add to and update your memory.",
  },
  {
    key: "edit",
    title: "Edit Library",
    verb: "edit your library",
    description:
      "Let connected apps save links, organize saves and move them to the Trash.",
  },
] as const;

function useAccess() {
  const [agent, patch, loaded] = usePrefs("agent");
  const id = window.pond.libraryId();
  const access = libraryAccess(agent, id);
  function update({
    open,
    ...changes
  }: Partial<LibraryAccess & { open: boolean }>) {
    const delta: Partial<Prefs["agent"]> = {};
    if (open !== undefined) delta.mcpOpen = open;
    if (Object.keys(changes).length) {
      delta.mcpAccess = {
        defaults: agent.mcpAccess.defaults,
        libraries: { [id]: { ...access, ...changes } },
      };
    }
    return patch(delta);
  }
  return {
    access: { ...access, open: agent.mcpOpen },
    update,
    loaded,
    bound: !!id && id !== "unbound",
  };
}

const listFormat = new Intl.ListFormat("en", {
  style: "long",
  type: "conjunction",
});

/** What connected apps may do, or null when every kind of access is off. */
function mcpAccessLine(
  agent: LibraryAccess & { open: boolean },
): string | null {
  const allowed = ACCESS.flatMap((item) => {
    return agent[item.key] ? [item.verb] : [];
  });
  return allowed.length ? `On · Apps can ${listFormat.format(allowed)}` : null;
}

export function McpSection() {
  const { access: switches, update, loaded, bound } = useAccess();
  const access = mcpAccessLine(switches);

  return (
    <Settings.Page>
      <Settings.Header>
        <Settings.HeaderText>
          <Settings.Title>{mcpSection.title}</Settings.Title>
          <Settings.Description>{mcpSection.description}</Settings.Description>
        </Settings.HeaderText>
      </Settings.Header>
      <Settings.Section>
        {access ? (
          <StatusCard title="MCP Server">{access}</StatusCard>
        ) : (
          <StatusCard
            title="MCP Is Off"
            action={
              <Button
                size="sm"
                variant="secondary"
                disabled={!loaded || !bound}
                onClick={() =>
                  void update({ search: true, open: true, export: true })
                }
              >
                Turn On
              </Button>
            }
          >
            Apps on this computer can&apos;t use your library.
          </StatusCard>
        )}
      </Settings.Section>
      {access ? <ClientsSection /> : null}
      <FishServersSection />
      <AccessSection />
    </Settings.Page>
  );
}

function AccessSection() {
  const { access: agent, update, loaded, bound } = useAccess();
  const { data: info } = useQuery({
    queryKey: ["library-info"],
    queryFn: () => window.pond.query("library.info", {}),
  });
  return (
    <Settings.Section>
      <Settings.SectionDetails>
        <Settings.SectionTitle>Settings</Settings.SectionTitle>
        <Settings.SectionDescription>
          Applies to {info?.name ?? "this library"} on this computer.
        </Settings.SectionDescription>
      </Settings.SectionDetails>
      <Settings.List>
        {ACCESS.map((item) => {
          const needsSearch = item.key === "edit" && !agent.search;
          return (
            <Settings.Item key={item.key}>
              <Settings.ItemDetails>
                <Settings.ItemTitle>{item.title}</Settings.ItemTitle>
                <Settings.ItemDescription>
                  {needsSearch
                    ? "Turn on Search Saves to let apps edit your library."
                    : item.description}
                </Settings.ItemDescription>
              </Settings.ItemDetails>
              <Settings.ItemControl>
                <Switch.Root
                  aria-label={item.title}
                  checked={!needsSearch && agent[item.key]}
                  disabled={
                    !loaded || needsSearch || (!bound && item.key !== "open")
                  }
                  onCheckedChange={(checked) => {
                    void update(
                      item.key === "search" && !checked
                        ? { search: false, edit: false }
                        : { [item.key]: checked },
                    );
                  }}
                />
              </Settings.ItemControl>
            </Settings.Item>
          );
        })}
      </Settings.List>
    </Settings.Section>
  );
}

function ClientsSection() {
  /** Only some clients can be checked; the rest show no status rather than a guess. */
  const detected = useQuery({
    queryKey: ["mcp-clients"],
    queryFn: async () =>
      (await window.pond.query("agent.mcpClients", {})).clients,
    retry: false,
  });
  return (
    <Settings.Section>
      <Settings.List>
        <Settings.ListHeader>
          {formatPlural(MCP_HOST_CATALOG.length, {
            one: "Client",
            other: "Clients",
          })}
        </Settings.ListHeader>
        {MCP_HOST_CATALOG.map((host) => (
          <HostRow
            key={host.id}
            host={host}
            client={detected.data?.find((entry) => entry.id === host.id)}
          />
        ))}
      </Settings.List>
    </Settings.Section>
  );
}

function HostRow({
  host,
  client,
}: {
  host: McpHostDefinition;
  client: McpClientStatus | undefined;
}) {
  const queries = useQueryClient();
  return (
    <Settings.Item>
      <Settings.ItemDetails>
        <Settings.ItemTitle>{host.name}</Settings.ItemTitle>
        {client ? (
          <Settings.ItemDescription>
            {client.connected ? "Connected" : "Not connected"}
          </Settings.ItemDescription>
        ) : null}
      </Settings.ItemDetails>
      <Settings.ItemControl>
        {client?.connected ? null : <HostPopover host={host} />}
        <SpecMoreMenu
          label={`${host.name} Actions`}
          buildItems={() => hostActions(host, queries)}
        />
      </Settings.ItemControl>
    </Settings.Item>
  );
}

function hostActions(
  host: McpHostDefinition,
  queries: QueryClient,
): Array<MenuItemSpec> {
  const copy: MenuItemSpec = {
    label: "Copy Config",
    icon: <IconCopy />,
    onClick: () => void copyConfig(host, queries),
  };
  if (!isMcpInstallHost(host.id)) return [copy];
  return [
    {
      label: host.addLabel,
      icon: <IconPlus />,
      onClick: () => void addPondToHost(host),
    },
    copy,
  ];
}

async function copyConfig(host: McpHostDefinition, queries: QueryClient) {
  let json: string;
  try {
    json = (await queries.fetchQuery(mcpSnippetQuery(host.id))).json;
  } catch (error) {
    notify({
      id: "mcp-copy",
      title: "Couldn't Copy the Config",
      description: errorCopy(error, "Try again."),
    });
    return;
  }
  await copySetupText(json, "Couldn't Copy the Config");
}
