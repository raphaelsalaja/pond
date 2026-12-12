import { IconTrash } from "@pond/icons";
import { API_TOKEN_SCOPE_LABELS } from "@pond/schema/api";
import type { ApiTokenInfo } from "@pond/schema/api";
import { Button, Dialog, Settings } from "@pond/ui";
import type { QueryResult } from "@shared/query-contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SpecMoreMenu } from "@/shared/components/spec-context-menu";
import { errorCopy } from "@/shared/lib/error-copy";
import { formatPlural } from "@/shared/lib/format";
import { THIS_DEVICE } from "@/shared/lib/platform";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";
import { notify } from "@/shared/lib/toast";
import { StatusCard } from "../status-card";
import { CreateTokenDialog } from "./create-dialog";

const TOKENS_KEY = ["api-tokens"];
const STATUS_KEY = ["api-status"];

type ApiStatus = QueryResult<"api.status">;

/** Where the API listens, in words: 0.0.0.0 answers every device on the network. */
export function apiAddress(status: Extract<ApiStatus, { running: true }>) {
  return status.host === "0.0.0.0"
    ? `Running on port ${status.port} for devices on your network`
    : `Running on ${status.host}:${status.port}`;
}

export function LocalApiSection() {
  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => window.pond.query("api.status", {}),
  });
  const off = status.data?.running === false;

  return (
    <Settings.Page>
      <Settings.Header>
        <Settings.HeaderText>
          <Settings.Title>Local API</Settings.Title>
          <Settings.Description>
            Let scripts and apps on {THIS_DEVICE} use this library over HTTP
            while Pond is open.
          </Settings.Description>
        </Settings.HeaderText>
      </Settings.Header>
      <Settings.Section>
        <ApiStatusCard
          status={status.data}
          failed={status.isError && status.data === undefined}
          fetching={status.isFetching}
          onRetry={() => void status.refetch()}
        />
      </Settings.Section>
      {off ? null : <TokensSection />}
    </Settings.Page>
  );
}

function ApiStatusCard({
  status,
  failed,
  fetching,
  onRetry,
}: {
  status: ApiStatus | undefined;
  failed: boolean;
  fetching: boolean;
  onRetry: () => void;
}) {
  const client = useQueryClient();
  const turnOn = useMutation({
    mutationFn: () => window.pond.query("api.restart", {}),
    onSuccess: (result) => {
      if (result.ok) return;
      notify({
        id: "local-api-restart",
        title: "Couldn't Turn On the Local API",
        description: result.error,
      });
    },
    onError: (cause) => {
      notify({
        id: "local-api-restart",
        title: "Couldn't Turn On the Local API",
        description: errorCopy(cause, "Try again."),
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey: STATUS_KEY }),
  });

  if (failed) {
    return (
      <StatusCard
        title="Local API"
        status="error"
        action={
          <Button
            size="sm"
            variant="secondary"
            loading={fetching}
            onClick={onRetry}
          >
            Try Again
          </Button>
        }
      >
        Couldn&apos;t check the Local API. Try again, or reopen Settings.
      </StatusCard>
    );
  }
  if (!status) {
    return <StatusCard title="Local API">Checking</StatusCard>;
  }
  if (status.running) {
    return (
      <StatusCard title="Local API" status="on">
        {apiAddress(status)}
      </StatusCard>
    );
  }
  return (
    <StatusCard
      title="Local API Is Off"
      status={status.error ? "error" : "off"}
      action={
        <Button
          size="sm"
          variant="secondary"
          loading={turnOn.isPending}
          onClick={() => turnOn.mutate()}
        >
          Turn On
        </Button>
      }
    >
      {status.error
        ? `${status.error} Apps on this computer can't reach your library.`
        : "Apps on this computer can't reach your library."}
    </StatusCard>
  );
}

function TokensSection() {
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const tokens = useQuery({
    queryKey: TOKENS_KEY,
    queryFn: async () => (await window.pond.query("apiTokens.list", {})).tokens,
  });
  const refresh = () => client.invalidateQueries({ queryKey: TOKENS_KEY });

  return (
    <Settings.Section>
      <Settings.List>
        <Settings.ListHeader>
          <span>
            {tokens.data?.length
              ? formatPlural(tokens.data.length, {
                  one: "Token",
                  other: "Tokens",
                })
              : "Tokens"}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setCreating(true)}
          >
            New Token
          </Button>
        </Settings.ListHeader>
        {tokens.data?.length ? (
          tokens.data.map((token) => (
            <TokenRow key={token.id} token={token} onRevoked={refresh} />
          ))
        ) : tokens.isError && tokens.data === undefined ? (
          <Settings.Item>
            <Settings.ItemDetails>
              <Settings.ItemTitle>Couldn&apos;t Load Tokens</Settings.ItemTitle>
              <Settings.ItemDescription data-error>
                {errorCopy(tokens.error, "Try again, or reopen Settings.")}
              </Settings.ItemDescription>
            </Settings.ItemDetails>
            <Settings.ItemControl>
              <Button
                size="sm"
                variant="secondary"
                loading={tokens.isFetching}
                onClick={() => void refresh()}
              >
                Try Again
              </Button>
            </Settings.ItemControl>
          </Settings.Item>
        ) : (
          <Settings.Item>
            <Settings.ItemDetails>
              <Settings.ItemTitle>
                {tokens.isPending ? "Loading Tokens" : "No Tokens"}
              </Settings.ItemTitle>
              <Settings.ItemDescription>
                Give each tool its own token so you can revoke it alone.
              </Settings.ItemDescription>
            </Settings.ItemDetails>
          </Settings.Item>
        )}
      </Settings.List>
      {creating ? (
        <CreateTokenDialog
          onCreated={refresh}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </Settings.Section>
  );
}

function TokenRow({
  token,
  onRevoked,
}: {
  token: ApiTokenInfo;
  onRevoked: () => Promise<void>;
}) {
  const access = token.scopes
    .map((scope) => API_TOKEN_SCOPE_LABELS[scope])
    .join(", ");
  const used = token.lastUsedAt
    ? `Last used ${relativeTimeFromMs(token.lastUsedAt)}`
    : "Never used";
  return (
    <Settings.Item>
      <Settings.ItemDetails>
        <Settings.ItemTitle>{token.name}</Settings.ItemTitle>
        <Settings.ItemDescription>
          {used} · {access}
        </Settings.ItemDescription>
      </Settings.ItemDetails>
      <Settings.ItemControl>
        <SpecMoreMenu
          label={`${token.name} Actions`}
          buildItems={() => [
            {
              label: "Revoke",
              icon: <IconTrash />,
              variant: "destructive",
              onClick: () =>
                Dialog.confirm({
                  title: "Revoke Token",
                  description: `Tools using ${token.name} lose access right away.`,
                  confirmLabel: "Revoke",
                  confirmVariant: "destructive",
                  onConfirm: async () => {
                    const { ok } = await window.pond.query("apiTokens.revoke", {
                      id: token.id,
                    });
                    await onRevoked();
                    if (!ok) throw new Error("That token was already revoked.");
                  },
                }),
            },
          ]}
        />
      </Settings.ItemControl>
    </Settings.Item>
  );
}
