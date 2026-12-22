import { IconCopy, IconEraser } from "@pond/icons";
import { Button } from "@pond/ui";
import { messages } from "@shared/i18n";
import { notify } from "@/shared/lib/toast";
import { DetailSection } from "../detail-section";
import styles from "./styles.module.css";

const t = messages("saveDetails");

interface EnrichedTextProps {
  title: string;
  text: string;
  /** Set for text an agent wrote, which says so and can be cleared. */
  onClear?: () => void;
}

export function EnrichedText({ title, text, onClear }: EnrichedTextProps) {
  async function copy() {
    await window.pond.query("clipboard.writeText", { text });
    notify({
      id: "copy-enriched-text",
      title: t("textCopiedMessage", { title }),
    });
  }

  return (
    <DetailSection
      title={title}
      action={
        <div className={styles.actions}>
          {onClear ? (
            <Button
              type="button"
              icon
              size="xs"
              variant="ghost"
              aria-label={t("clearTextLabel", { title })}
              onClick={onClear}
            >
              <IconEraser size={12} />
            </Button>
          ) : null}
          <Button
            type="button"
            icon
            size="xs"
            variant="ghost"
            aria-label={t("copyTextLabel", { title })}
            onClick={() => void copy()}
          >
            <IconCopy size={12} />
          </Button>
        </div>
      }
    >
      <div className={styles.card}>
        <p className={styles.text} data-scroll-fade="vertical">
          {text}
        </p>
        {onClear ? (
          <p className={styles.author}>{t("agentTextLabel")}</p>
        ) : null}
      </div>
    </DetailSection>
  );
}
