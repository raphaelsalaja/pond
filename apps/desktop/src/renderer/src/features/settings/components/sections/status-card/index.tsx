import { Settings } from "@pond/ui";
import type { ReactNode } from "react";

/** The one-row card at the top of a connection page that says whether it works. */
export function StatusCard({
  title,
  error,
  children,
  action,
}: {
  title: ReactNode;
  /** Colors the line as a failure. */
  error?: boolean;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Settings.List>
      <Settings.Item>
        <Settings.ItemDetails>
          <Settings.ItemTitle>{title}</Settings.ItemTitle>
          <Settings.ItemDescription data-error={error || undefined}>
            {children}
          </Settings.ItemDescription>
        </Settings.ItemDetails>
        {action ? <Settings.ItemControl>{action}</Settings.ItemControl> : null}
      </Settings.Item>
    </Settings.List>
  );
}
