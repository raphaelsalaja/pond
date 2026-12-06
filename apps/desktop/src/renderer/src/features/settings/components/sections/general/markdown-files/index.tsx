import { Button, Settings } from "@pond/ui";
import { useState } from "react";
import { notify } from "@/shared/lib/toast";

export function MarkdownDefaultAppRow() {
  const [busy, setBusy] = useState(false);

  async function setDefault() {
    setBusy(true);
    try {
      const result = await window.pond.setDefaultMarkdownApp();
      notify({
        id: "markdown-default-app",
        title: result.ok
          ? "Markdown Files Open with Pond"
          : "Couldn't Set Default App",
        description: result.ok
          ? "Pond is now the default app for .md and .markdown files."
          : `${result.error ?? "Try again."}`,
        timeout: 5000,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Settings.ItemDetails>
        <Settings.ItemTitle>Open Markdown Files with Pond</Settings.ItemTitle>
        <Settings.ItemDescription>
          Makes Pond the default app for .md and .markdown files.
        </Settings.ItemDescription>
      </Settings.ItemDetails>
      <Settings.ItemControl>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          loading={busy}
          onClick={() => void setDefault()}
        >
          Set as Default
        </Button>
      </Settings.ItemControl>
    </>
  );
}

export function MarkdownQuickLookRow() {
  const [busy, setBusy] = useState(false);

  async function openSettingsPane() {
    setBusy(true);
    try {
      const result = await window.pond.openExtensionSettings();
      if (!result.ok) {
        notify({
          id: "markdown-quicklook-settings",
          title: "Couldn't Open Extension Settings",
          description: "Open System Settings and choose Extensions.",
          timeout: 5000,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Settings.ItemDetails>
        <Settings.ItemTitle>Markdown Quick Look</Settings.ItemTitle>
        <Settings.ItemDescription>
          Quick Look settings live in System Settings, and the default app does
          not change preview precedence.
        </Settings.ItemDescription>
      </Settings.ItemDetails>
      <Settings.ItemControl>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          loading={busy}
          onClick={() => void openSettingsPane()}
        >
          Open Extension Settings
        </Button>
      </Settings.ItemControl>
    </>
  );
}
