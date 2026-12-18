import { IconXmark } from "@pond/icons";
import { Button, Input } from "@pond/ui";
import { messages } from "@shared/i18n";
import { motion } from "motion/react";
import { useState } from "react";
import { gentleSpring } from "@/shared/lib/motion";
import styles from "./styles.module.css";

const searchText = messages("search");

/**
 * The search along the bottom of the map: what's typed gathers the Saves that match it, by words and meaning, into the
 * middle of the map and fades the rest away. While a search or See Similar is showing, it names what's shown and how
 * many, with an X beside it that brings the whole map back.
 */
export function ExploreSearch({
  showing,
  busy,
  onSearch,
  onClear,
  layoutId,
}: {
  /** What's gathered on the map now, or null for the whole map. */
  showing: { label: string; count: number | null } | null;
  busy: boolean;
  onSearch: (query: string) => void;
  onClear: () => void;
  /** Shared with the selection bar that takes the search's place, so each grows out of the other. */
  layoutId?: string;
}) {
  const [query, setQuery] = useState("");
  return (
    <form
      role="search"
      className={styles.search}
      onSubmit={(event) => {
        event.preventDefault();
        const text = query.trim();
        if (text) onSearch(text);
      }}
    >
      {showing ? (
        <div className={styles.showing}>
          <p className={styles.summary} aria-live="polite">
            <span className={styles.label}>{showing.label}</span>
            {showing.count === null ? null : (
              <span className={styles.count}>
                {showing.count.toLocaleString()}{" "}
                {showing.count === 1 ? "Save" : "Saves"}
              </span>
            )}
          </p>
          <Button
            icon
            size="xs"
            variant="ghost"
            aria-label="Show Every Save"
            onClick={() => {
              setQuery("");
              onClear();
            }}
          >
            <IconXmark />
          </Button>
        </div>
      ) : null}
      <motion.div
        className={styles.pill}
        data-showing={showing ? "" : undefined}
        layoutId={layoutId}
        layoutDependency={layoutId}
        style={{ borderRadius: 999 }}
        transition={gentleSpring}
      >
        <motion.div
          className={styles.content}
          initial={layoutId ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.12, duration: 0.16 }}
        >
          <Input.Root size="md" rounding="full" className={styles.field}>
            <Input.Field
              aria-label="Search the map"
              placeholder={searchText("placeholder")}
              value={query}
              disabled={busy}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  const text = query.trim();
                  if (text) onSearch(text);
                  return;
                }
                if (event.key !== "Escape" || !showing) return;
                event.preventDefault();
                setQuery("");
                onClear();
              }}
            />
          </Input.Root>
        </motion.div>
      </motion.div>
    </form>
  );
}
