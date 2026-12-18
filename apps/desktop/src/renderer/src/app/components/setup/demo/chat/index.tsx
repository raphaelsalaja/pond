import { messages } from "@shared/i18n";
import { Art } from "../art";
import { PaneHeader } from "../pane-header";
import styles from "./styles.module.css";

const t = messages("onboarding");

export function Chat({ connected = true }: { connected?: boolean }) {
  return (
    <div className={styles.chat}>
      <PaneHeader>
        <span className={styles.title}>Koi</span>
      </PaneHeader>
      {connected ? (
        <div className={styles.thread}>
          <span className={styles.ask}>{t("demoChatAsk")}</span>
          <span className={styles.turn}>
            <span className={styles.typing}>
              <span />
              <span />
              <span />
            </span>
            <span className={styles.reply}>{t("demoChatReply")}</span>
          </span>
          <span className={styles.attachment}>
            <span className={styles.thumb}>
              <Art kind="sunset" size="slot" />
            </span>
            <span className={styles.caption}>
              <span className={styles.name}>Sunset over the bay</span>
              <span className={styles.meta}>Photography</span>
            </span>
          </span>
        </div>
      ) : (
        <div className={styles.thread}>
          <span className={styles.empty}>{t("demoChatEmptyMessage")}</span>
        </div>
      )}
    </div>
  );
}
