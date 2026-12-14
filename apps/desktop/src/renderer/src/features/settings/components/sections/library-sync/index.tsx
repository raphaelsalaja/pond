import { Button, Dialog, Settings } from "@pond/ui";
import type {
  LibrarySyncJoin,
  LibrarySyncStatus,
} from "@shared/library-sync-contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { switchLibrary } from "@/features/library";
import { errorCopy } from "@/shared/lib/error-copy";
import { THIS_DEVICE } from "@/shared/lib/platform";
import { notify } from "@/shared/lib/toast";
import { StatusCard } from "../status-card";
import { PairDialog } from "./pair-dialog";
import { SetupDialog } from "./setup-dialog";
import { progressLine, statusCopy } from "./status";

const STATUS_KEY = ["library-sync-status"];

type Action =
  | "librarySync.syncNow"
  | "librarySync.pause"
  | "librarySync.resume"
  | "librarySync.disconnect"
  | "librarySync.dismissJoin";

function useAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: Action) => window.pond.query(name, {}),
    onError: (cause) => {
      notify({
        id: "library-sync",
        title: "Couldn't Change Sync",
        description: errorCopy(cause, "Try again."),
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey: STATUS_KEY }),
  });
}

export function LibrarySyncSection() {
  const client = useQueryClient();
  const [settingUp, setSettingUp] = useState(false);
  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => window.pond.query("librarySync.status", {}),
    refetchInterval: (query) => {
      const data = query.state.data;
      const busy =
        data?.state === "syncing" || data?.join?.state === "downloading";
      return busy ? 1000 : 5000;
    },
  });
  const refresh = () => void client.invalidateQueries({ queryKey: STATUS_KEY });

  return (
    <Settings.Page>
      <Settings.Header>
        <Settings.HeaderText>
          <Settings.Title>Sync</Settings.Title>
          <Settings.Description>
            Keep this Library the same on your computers through a storage
            bucket you own. Pond encrypts every file before it leaves{" "}
            {THIS_DEVICE}.
          </Settings.Description>
        </Settings.HeaderText>
      </Settings.Header>
      {status.data?.join ? (
        <Settings.Section>
          <JoinCard join={status.data.join} />
        </Settings.Section>
      ) : null}
      <Settings.Section>
        {status.data ? (
          <SyncStatusCard
            status={status.data}
            onSetUp={() => setSettingUp(true)}
          />
        ) : status.isError ? (
          <StatusCard
            title="Sync"
            error
            action={
              <Button
                size="sm"
                variant="secondary"
                loading={status.isFetching}
                onClick={refresh}
              >
                Try Again
              </Button>
            }
          >
            Couldn&apos;t check sync. Try again, or reopen Settings.
          </StatusCard>
        ) : (
          <StatusCard title="Sync">Checking</StatusCard>
        )}
      </Settings.Section>
      {status.data && status.data.state !== "off" ? (
        <BucketSection status={status.data} />
      ) : null}
      {settingUp ? (
        <SetupDialog onClose={() => setSettingUp(false)} onChanged={refresh} />
      ) : null}
    </Settings.Page>
  );
}

function SyncStatusCard({
  status,
  onSetUp,
}: {
  status: LibrarySyncStatus;
  onSetUp: () => void;
}) {
  const action = useAction();
  const copy = statusCopy(status);
  const button = (name: Action, label: string) => (
    <Button
      size="sm"
      variant="secondary"
      loading={action.isPending && action.variables === name}
      onClick={() => action.mutate(name)}
    >
      {label}
    </Button>
  );
  const control =
    status.state === "off" ? (
      <Button size="sm" variant="secondary" onClick={onSetUp}>
        Set Up Sync
      </Button>
    ) : status.state === "paused" ? (
      button("librarySync.resume", "Resume")
    ) : status.state === "error" || status.state === "idle" ? (
      button("librarySync.syncNow", "Sync Now")
    ) : null;

  return (
    <StatusCard title={copy.title} error={copy.error} action={control}>
      {copy.line}
    </StatusCard>
  );
}

function bucketLine(status: LibrarySyncStatus): string {
  const bucket = status.bucket ?? "";
  if (!status.endpoint) return `${bucket} on Amazon S3`;
  try {
    return `${bucket} at ${new URL(status.endpoint).host}`;
  } catch {
    return `${bucket} at ${status.endpoint}`;
  }
}

function BucketSection({ status }: { status: LibrarySyncStatus }) {
  const action = useAction();
  const [pairing, setPairing] = useState(false);
  const canPause =
    status.state === "idle" ||
    status.state === "syncing" ||
    status.state === "error" ||
    status.state === "offline";

  return (
    <Settings.Section>
      <Settings.List>
        <Settings.Item>
          <Settings.ItemDetails>
            <Settings.ItemTitle>Bucket</Settings.ItemTitle>
            <Settings.ItemDescription>
              {bucketLine(status)}
            </Settings.ItemDescription>
          </Settings.ItemDetails>
        </Settings.Item>
        <Settings.Item>
          <Settings.ItemDetails>
            <Settings.ItemTitle>Add iPhone</Settings.ItemTitle>
            <Settings.ItemDescription>
              Scan a code with your iPhone to open this Library there.
            </Settings.ItemDescription>
          </Settings.ItemDetails>
          <Settings.ItemControl>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setPairing(true)}
            >
              Show Code
            </Button>
          </Settings.ItemControl>
        </Settings.Item>
        {canPause ? (
          <Settings.Item>
            <Settings.ItemDetails>
              <Settings.ItemTitle>Pause Sync</Settings.ItemTitle>
              <Settings.ItemDescription>
                Changes wait on {THIS_DEVICE} until you resume.
              </Settings.ItemDescription>
            </Settings.ItemDetails>
            <Settings.ItemControl>
              <Button
                size="sm"
                variant="secondary"
                loading={
                  action.isPending && action.variables === "librarySync.pause"
                }
                onClick={() => action.mutate("librarySync.pause")}
              >
                Pause
              </Button>
            </Settings.ItemControl>
          </Settings.Item>
        ) : null}
        <Settings.Item>
          <Settings.ItemDetails>
            <Settings.ItemTitle>Stop Syncing</Settings.ItemTitle>
            <Settings.ItemDescription>
              The bucket and your other computers keep their copy.
            </Settings.ItemDescription>
          </Settings.ItemDetails>
          <Settings.ItemControl>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                Dialog.confirm({
                  title: "Stop Syncing This Library",
                  description: `Pond stops syncing it on ${THIS_DEVICE}. The bucket and your other computers keep their copy, and the same sync password sets it up again.`,
                  confirmLabel: "Stop Syncing",
                  confirmVariant: "destructive",
                  onConfirm: async () => {
                    await action.mutateAsync("librarySync.disconnect");
                  },
                })
              }
            >
              Stop Syncing
            </Button>
          </Settings.ItemControl>
        </Settings.Item>
      </Settings.List>
      {pairing ? <PairDialog onClose={() => setPairing(false)} /> : null}
    </Settings.Section>
  );
}

function JoinCard({ join }: { join: LibrarySyncJoin }) {
  const action = useAction();
  const dismiss = () => action.mutate("librarySync.dismissJoin");
  if (join.state === "downloading") {
    return (
      <StatusCard title="Downloading Synced Library">
        {join.progress ? progressLine(join.progress) : "Reading the bucket"}
      </StatusCard>
    );
  }
  if (join.state === "failed") {
    return (
      <StatusCard
        title="Couldn't Download the Library"
        error
        action={
          <Button size="sm" variant="secondary" onClick={dismiss}>
            Dismiss
          </Button>
        }
      >
        {join.error ?? "The bucket didn't answer."} Set up sync again to retry.
      </StatusCard>
    );
  }
  return (
    <StatusCard
      title="Synced Library Downloaded"
      action={
        <Button
          size="sm"
          onClick={() => {
            dismiss();
            void switchLibrary(join.path);
          }}
        >
          Open Library
        </Button>
      }
    >
      Every file is on {THIS_DEVICE}. Open it to start using it here.
    </StatusCard>
  );
}
