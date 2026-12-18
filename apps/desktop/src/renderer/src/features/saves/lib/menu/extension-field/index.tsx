import { Input } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useState } from "react";
import { formatNumber } from "@/shared/lib/format";
import { notify } from "@/shared/lib/toast";
import styles from "./styles.module.css";

const t = messages("saveMenu");

export function ExtensionField({ ids }: { ids: Array<string> }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    const extension = value.trim().replace(/^\./, "");
    if (!extension || busy) return;
    setBusy(true);
    try {
      const result = await window.pond.query("saves.batchEditExtension", {
        ids,
        extension,
      });
      notify({
        id: "batch-extension",
        title: t("extensionsChangedMessage"),
        description: t("filesChangedDescription", {
          count: result.changedFiles,
          number: formatNumber(result.changedFiles),
        }),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={styles.field}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Input.Root size="sm">
        <Input.Field
          aria-label={t("extensionLabel")}
          placeholder="png"
          value={value}
          disabled={busy}
          onValueChange={setValue}
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        />
      </Input.Root>
    </form>
  );
}
