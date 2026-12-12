import { Button, Settings } from "@pond/ui";
import log from "electron-log/renderer";
import { useCallback, useEffect, useState } from "react";
import { loadPrefs, usePrefs } from "@/shared/state/prefs";

/** A failed read is not a slow one: an error with Try Again replaces a loader that would never end. */
export function LoadFailed({
  what,
  description,
  onRetry,
}: {
  what: string;
  description: string;
  onRetry: () => void;
}) {
  return (
    <Settings.List>
      <Settings.Item>
        <Settings.ItemDetails>
          <Settings.ItemTitle>{`Couldn't Load ${what}`}</Settings.ItemTitle>
          <Settings.ItemDescription role="alert" data-error>
            {description}
          </Settings.ItemDescription>
        </Settings.ItemDetails>
        <Settings.ItemControl>
          <Button size="sm" variant="secondary" onClick={onRetry}>
            Try Again
          </Button>
        </Settings.ItemControl>
      </Settings.Item>
    </Settings.List>
  );
}

export const PREFS_LOAD_FAILED = "Pond couldn't read your settings. Try again.";

/** Agent prefs plus whether reading them failed, so a page can offer Try Again instead of waiting forever. */
export function useAgentPrefs() {
  const [agent, , loaded] = usePrefs("agent");
  const [failed, setFailed] = useState(false);
  const fail = useCallback((cause: unknown) => {
    log.error(cause);
    setFailed(true);
  }, []);
  useEffect(() => {
    void loadPrefs().catch(fail);
  }, [fail]);
  const retry = useCallback(() => {
    setFailed(false);
    void loadPrefs().catch(fail);
  }, [fail]);
  return { agent, loaded, failed: failed && !loaded, retry };
}
