import { Button, Select, Settings } from "@pond/ui";
import type { LibraryMarkSource } from "@shared/library-mark";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { LibraryCustomizeDialog } from "@/features/library/customize";
import defaultAppIcon from "@/generated/app-icon-previews/aqua.png";
import styles from "./styles.module.css";

const LibraryInfoSchema = z.object({
  path: z.string(),
  name: z.string(),
  icon: z.string().nullable(),
  mark: z.custom<LibraryMarkSource>().nullable().catch(null),
});

type LibraryInfo = z.infer<typeof LibraryInfoSchema>;

export function LibrarySettings() {
  const { data: info } = useQuery({
    queryKey: ["library-info"],
    queryFn: async () =>
      LibraryInfoSchema.parse(await window.pond.query("library.info", {})),
  });
  const { data: recent = [] } = useQuery({
    queryKey: ["recent-libraries"],
    queryFn: () => window.pond.query("library.recent", {}),
  });

  const { data: status = [] } = useQuery({
    queryKey: ["library-status"],
    queryFn: () => window.pond.query("library.status", {}),
    /** A holder, a request or a finished Save changes the line without telling this window. */
    refetchInterval: 5000,
  });

  const openRecent = useMutation({
    mutationFn: async (path: string) => {
      const result = await window.pond.query("library.switchTo", { path });
      if (!result.ok && result.reason !== "cancelled") {
        throw new Error(result.error ?? "Couldn't open library.");
      }
    },
  });

  return (
    <Settings.List>
      <LibraryIdentitySettings info={info} />
      {status.length > 0 ? (
        <Settings.Item id="setting-library-status">
          <Settings.ItemDetails>
            <Settings.ItemTitle>Status</Settings.ItemTitle>
            {status.map((library) => (
              <Settings.ItemDescription key={library.path}>
                {status.length > 1 ? (
                  <span className={styles["status-name"]}>{library.name}</span>
                ) : null}
                {library.line}
              </Settings.ItemDescription>
            ))}
          </Settings.ItemDetails>
        </Settings.Item>
      ) : null}
      {recent.length > 1 ? (
        <Settings.Item id="setting-library-recent">
          <Settings.ItemDetails>
            <Settings.ItemTitle>Recent Libraries</Settings.ItemTitle>
            <Settings.ItemDescription>
              Switch to a library you&apos;ve opened before.
              <StatusNote error={openRecent.error?.message} />
            </Settings.ItemDescription>
          </Settings.ItemDetails>
          <Settings.ItemControl>
            <Select.Root
              value={recent.find((entry) => entry.active)?.path ?? ""}
              disabled={openRecent.isPending}
              onValueChange={(path) => {
                if (path) openRecent.mutate(path);
              }}
            >
              <Select.Trigger aria-label="Recent Libraries">
                <Select.Value>
                  {(path: string) =>
                    recent.find((entry) => entry.path === path)?.name ??
                    "Choose Library"
                  }
                </Select.Value>
              </Select.Trigger>
              <Select.Portal>
                <Select.Positioner sideOffset={6}>
                  <Select.Popup>
                    <Select.Items
                      items={recent.map((entry) => ({
                        value: entry.path,
                        label: entry.available
                          ? entry.name
                          : `${entry.name} (Unavailable)`,
                        disabled: !entry.available,
                      }))}
                    />
                  </Select.Popup>
                </Select.Positioner>
              </Select.Portal>
            </Select.Root>
          </Settings.ItemControl>
        </Settings.Item>
      ) : null}
    </Settings.List>
  );
}

function LibraryIdentitySettings({ info }: { info?: LibraryInfo }) {
  const [customizing, setCustomizing] = useState(false);
  return (
    <Settings.Item id="setting-library-identity">
      <span className={styles.logo} aria-hidden>
        <img src={info?.icon ?? defaultAppIcon} alt="" />
      </span>
      <Settings.ItemDetails>
        <Settings.ItemTitle>{info?.name ?? "Library"}</Settings.ItemTitle>
        <Settings.ItemDescription title={info?.path}>
          {info?.path}
        </Settings.ItemDescription>
      </Settings.ItemDetails>
      <Settings.ItemControl>
        <Button
          size="sm"
          variant="secondary"
          disabled={!info}
          onClick={() => setCustomizing(true)}
        >
          Customize
        </Button>
      </Settings.ItemControl>
      {customizing && info ? (
        <LibraryCustomizeDialog
          library={info}
          onClose={() => setCustomizing(false)}
        />
      ) : null}
    </Settings.Item>
  );
}

function StatusNote({ error }: { error?: string | null }) {
  if (!error) return null;
  return (
    <span className={styles.error} role="alert">
      {error}
    </span>
  );
}
