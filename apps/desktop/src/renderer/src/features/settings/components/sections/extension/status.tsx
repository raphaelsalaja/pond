import { Button } from "@pond/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { BrowserExtensionDialog } from "@/shared/components/browser-extension-dialog";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";
import { StatusCard } from "../status-card";

/** The extension checks in with Pond every five minutes while its browser is open, so twice that means it's gone quiet. */
export const EXTENSION_CONNECTED_MS = 10 * 60_000;

const LAST_SEEN_KEY = ["extension-last-seen"];

interface ExtensionStatusLine {
  status: "on" | "off";
  line: string;
}

export function extensionStatus(
  at: number | null,
  now: number,
): ExtensionStatusLine {
  if (at === null) {
    return {
      status: "off",
      line: "Not connected. Install the extension, then open it once.",
    };
  }
  if (now - at < EXTENSION_CONNECTED_MS) {
    return { status: "on", line: "Connected" };
  }
  return { status: "off", line: `Last seen ${relativeTimeFromMs(at)}` };
}

export function ExtensionStatus() {
  const [installing, setInstalling] = useState(false);
  const seen = useQuery({
    queryKey: LAST_SEEN_KEY,
    queryFn: async () => {
      const { at } = await window.pond.query("sources.extensionLastSeen", {});
      return extensionStatus(at, Date.now());
    },
    refetchInterval: 30_000,
  });

  if (seen.isError && seen.data === undefined) {
    return (
      <StatusCard
        title="Pond Extension"
        status="error"
        action={
          <Button
            size="sm"
            variant="secondary"
            loading={seen.isFetching}
            onClick={() => void seen.refetch()}
          >
            Try Again
          </Button>
        }
      >
        Couldn&apos;t check the extension. Try again, or reopen Settings.
      </StatusCard>
    );
  }

  if (seen.data === undefined) {
    return <StatusCard title="Pond Extension">Checking</StatusCard>;
  }

  const { status, line } = seen.data;
  return (
    <>
      <StatusCard
        title="Pond Extension"
        status={status}
        action={
          status === "on" ? null : (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setInstalling(true)}
            >
              Set Up
            </Button>
          )
        }
      >
        {line}
      </StatusCard>
      <BrowserExtensionDialog open={installing} onOpenChange={setInstalling} />
    </>
  );
}
