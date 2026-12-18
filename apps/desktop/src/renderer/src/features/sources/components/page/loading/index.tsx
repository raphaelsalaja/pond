import { Empty, Loader } from "@pond/ui";
import { messages } from "@shared/i18n";
import styles from "./styles.module.css";

const t = messages("sources");

export function SourcesLoading() {
  return (
    <Empty.Root
      className={styles.root}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <Empty.Media>
        <Loader.Spinner />
      </Empty.Media>
      <Empty.Title>{t("loadingSourcesTitle")}</Empty.Title>
    </Empty.Root>
  );
}
