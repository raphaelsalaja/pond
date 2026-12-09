import { IconMagnifier, IconXmark } from "@pond/icons";
import { Button, Input } from "@pond/ui";
import { useState } from "react";
import styles from "./styles.module.css";

/**
 * The search along the bottom of the map: what's typed gathers the Saves that match it, by words and meaning, into the
 * middle of the map and fades the rest away. While a search or See Similar is showing, it names what's shown and how
 * many, and Clear brings the whole map back.
 */
export function ExploreSearch({
  showing,
  busy,
  onSearch,
  onClear,
}: {
  /** What's gathered on the map now, or null for the whole map. */
  showing: { label: string; count: number } | null;
  busy: boolean;
  onSearch: (query: string) => void;
  onClear: () => void;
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
        <p className={styles.showing} aria-live="polite">
          <span className={styles.label}>{showing.label}</span>
          <span className={styles.count}>
            {showing.count.toLocaleString()}{" "}
            {showing.count === 1 ? "Save" : "Saves"}
          </span>
        </p>
      ) : null}
      <Input.Root
        size="md"
        rounding="full"
        className={styles.field}
        data-showing={showing ? "" : undefined}
      >
        <Input.Icon>
          <IconMagnifier />
        </Input.Icon>
        <Input.Field
          aria-label="Search the map"
          placeholder="Search…"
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
        {showing ? (
          <Input.Action>
            <Button
              icon
              size="sm"
              variant="ghost"
              aria-label="Show Every Save"
              onClick={() => {
                setQuery("");
                onClear();
              }}
            >
              <IconXmark />
            </Button>
          </Input.Action>
        ) : null}
      </Input.Root>
    </form>
  );
}
