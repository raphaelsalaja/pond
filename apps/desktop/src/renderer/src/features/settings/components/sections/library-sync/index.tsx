import { Badge, Button, Dialog, Settings } from "@pond/ui";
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
import { PondAccountSection, usePondAccount } from "./pond-account";
import { SetupDialog } from "./setup-dialog";
import { progressLine, statusCopy } from "./status";
import styles from "./styles.module.css";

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
  const account = usePondAccount(status.data?.lastSyncedAt ?? null);
  const offersPondSync = Boolean(account.data?.server);

  return (
    <Settings.Page>
      <Settings.Header>
        <Settings.HeaderText>
          <Settings.Title>
            Sync <Badge className={styles.beta}>Beta</Badge>
          </Settings.Title>
          <Settings.Description>
            Keep this Library the same on your computers through{" "}
            {offersPondSync ? "Pond Sync or " : null}a storage bucket you own.
            Pond encrypts every file before it leaves {THIS_DEVICE}.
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
        <BucketSection
          status={status.data}
          offersIPhone={status.data.offersIPhone}
        />
      ) : null}
      <PondAccountSection
        syncing={status.data?.service === "pond"}
        account={account}
      />
      {status.data?.offersIPhone &&
      (status.data.state === "off" ||
        status.data.blockedBy === "iCloud Drive") ? (
        <ICloudSection />
      ) : null}
      {settingUp ? (
        <SetupDialog
          pondSync={
            offersPondSync
              ? account.data?.signedIn
                ? "signed_in"
                : "signed_out"
              : null
          }
          onClose={() => setSettingUp(false)}
          onChanged={refresh}
        />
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

function BucketSection({
  status,
  offersIPhone,
}: {
  status: LibrarySyncStatus;
  offersIPhone: boolean;
}) {
  const action = useAction();
  const pond = status.service === "pond";
  const holder = pond ? "Pond Sync" : "The bucket";
  const [pairing, setPairing] = useState(false);
  const canPause =
    status.state === "idle" ||
    status.state === "syncing" ||
    status.state === "error" ||
    status.state === "offline";

  return (
    <Settings.Section>
      <Settings.List>
        {pond ? null : (
          <Settings.Item>
            <Settings.ItemDetails>
              <Settings.ItemTitle>Bucket</Settings.ItemTitle>
              <Settings.ItemDescription>
                {bucketLine(status)}
              </Settings.ItemDescription>
            </Settings.ItemDetails>
          </Settings.Item>
        )}
        {offersIPhone ? (
          <Settings.Item>
            <Settings.ItemDetails>
              <Settings.ItemTitle>Add iPhone</Settings.ItemTitle>
              <Settings.ItemDescription>
                {pond
                  ? "On your iPhone, choose Sign In to Pond Sync and use the same email."
                  : "Scan a code with your iPhone to open this Library there."}
              </Settings.ItemDescription>
            </Settings.ItemDetails>
            {pond ? null : (
              <Settings.ItemControl>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setPairing(true)}
                >
                  Show Code
                </Button>
              </Settings.ItemControl>
            )}
          </Settings.Item>
        ) : null}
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
              {holder} and your other computers keep their copy.
            </Settings.ItemDescription>
          </Settings.ItemDetails>
          <Settings.ItemControl>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                Dialog.confirm({
                  title: "Stop Syncing This Library",
                  description: `Pond stops syncing it on ${THIS_DEVICE}. ${holder} and your other computers keep their copy, and the same sync password sets it up again.`,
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

const ICLOUD_KEY = ["library-sync-icloud"];

/** Opening the Library on iPhone with no bucket: keep it in iCloud Drive, and the phone opens it from there. */
function ICloudSection() {
  const client = useQueryClient();
  const icloud = useQuery({
    queryKey: ICLOUD_KEY,
    queryFn: () => window.pond.query("librarySync.iCloud", {}),
  });
  const move = useMutation({
    mutationFn: async (path: string) => {
      const result = await window.pond.query("library.move", { path });
      if (!result.ok) {
        throw new Error(
          result.reason === "destination_exists"
            ? "iCloud Drive already has a Library with this name. Rename this Library, then try again."
            : "Couldn't move the Library to iCloud Drive. Try again.",
        );
      }
    },
    onError: (cause) => {
      notify({
        id: "library-icloud",
        title: "Couldn't Move the Library",
        description: errorCopy(cause, "Try again."),
      });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ICLOUD_KEY });
      void client.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });
  const data = icloud.data;
  if (!data || (!data.inICloud && !data.movePath)) return null;

  return (
    <Settings.Section>
      <Settings.List>
        {data.inICloud ? (
          <Settings.Item>
            <Settings.ItemDetails>
              <Settings.ItemTitle>Open on iPhone</Settings.ItemTitle>
              <Settings.ItemDescription>
                This Library is in iCloud Drive. In Pond on your iPhone, choose
                Open From iCloud Drive, then pick {data.name}.
              </Settings.ItemDescription>
            </Settings.ItemDetails>
          </Settings.Item>
        ) : (
          <Settings.Item>
            <Settings.ItemDetails>
              <Settings.ItemTitle>Keep in iCloud Drive</Settings.ItemTitle>
              <Settings.ItemDescription>
                Open this Library on your iPhone with no bucket to set up.
              </Settings.ItemDescription>
            </Settings.ItemDetails>
            <Settings.ItemControl>
              <Button
                size="sm"
                variant="secondary"
                loading={move.isPending}
                onClick={() => {
                  const path = data.movePath;
                  if (!path) return;
                  Dialog.confirm({
                    title: "Move This Library to iCloud Drive",
                    description: `Pond copies ${data.name} to the Pond folder in iCloud Drive, checks the copy, then removes the original. Sync with a bucket stays off while it's there.`,
                    confirmLabel: "Move to iCloud Drive",
                    confirmVariant: "primary",
                    onConfirm: async () => {
                      await move.mutateAsync(path);
                    },
                  });
                }}
              >
                Move to iCloud Drive
              </Button>
            </Settings.ItemControl>
          </Settings.Item>
        )}
      </Settings.List>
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
