import { messages } from "@shared/i18n";
import { mutateSave } from "@/features/saves/lib/mutate";
import type { Save } from "@/features/saves/types";
import { InspectorTextField } from "@/shared/components/inspector-text-field";
import type { InspectorDrafts } from "@/shared/components/inspector-text-field";
import styles from "./styles.module.css";

const t = messages("saveDetails");

export function SaveIdentity({
  save,
  drafts,
  cacheKey,
}: {
  save: Save | undefined;
  drafts: InspectorDrafts;
  cacheKey: string;
}) {
  return (
    <InspectorTextField
      className={styles.title}
      drafts={drafts}
      cacheKey={`${cacheKey}:title`}
      label={t("titleLabel")}
      value={save ? (save.title ?? "") : null}
      multiline
      disabled={!save}
      variant="borderless"
      padding="compact"
      placeholder={t("untitledPlaceholder")}
      mixedPlaceholder={t("multipleTitlesPlaceholder")}
      commit={async (value) => {
        if (!save) return;
        await mutateSave(
          save.id,
          { title: value.trim() || null },
          { actorReason: "user:rename", throwOnError: true },
        );
      }}
    />
  );
}
