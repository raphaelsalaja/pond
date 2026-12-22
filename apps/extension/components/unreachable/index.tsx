import { Button } from "@pond/ui/button";
import { Empty } from "@pond/ui/empty";
import { sendMessage } from "@/utils/messaging";
import type { NativeUnreachable } from "@/utils/native";
import { STORE_URL, UNREACHABLE_COPY } from "@/utils/unreachable";

interface UnreachableProps {
  reason: NativeUnreachable;
  className?: string;
}

/** Stands in for the folder picker on a page while Pond can't be reached. */
export function Unreachable({ reason, className }: UnreachableProps) {
  const { title, description } = UNREACHABLE_COPY[reason];
  return (
    <Empty.Root size="card" className={className} role="status">
      <Empty.Title>{title}</Empty.Title>
      <Empty.Description>{description}</Empty.Description>
      <Empty.Action>
        {reason === "host_forbidden" ? (
          <Button
            variant="secondary"
            onClick={() => window.open(STORE_URL, "_blank", "noopener")}
          >
            Get Extension
          </Button>
        ) : (
          <Button
            variant="secondary"
            onClick={() => void sendMessage("openPond", undefined)}
          >
            Open Pond
          </Button>
        )}
      </Empty.Action>
    </Empty.Root>
  );
}
