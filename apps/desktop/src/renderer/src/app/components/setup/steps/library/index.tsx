import { IconFolder } from "@pond/icons";
import { Button, Field, Input, Toggle, ToggleGroup } from "@pond/ui";
import { messages } from "@shared/i18n";
import { formatNumber } from "@/shared/lib/format";
import { prettyPath } from "@/shared/lib/pretty-path";
import type { StepProps } from "../../model";
import styles from "./styles.module.css";

const t = messages("onboarding");

const LINKS = [
  {
    label: t("libraryStarLabel"),
    url: "https://github.com/raphaelsalaja/pond",
  },
  {
    label: t("libraryFollowLabel"),
    url: "https://x.com/raphaelsalaja",
  },
  {
    label: t("libraryCoffeeLabel"),
    url: "https://buymeacoffee.com/raphaelsalaja",
  },
] as const;

function Location({ profile, library, choices, update }: StepProps) {
  const unchosen =
    profile === "existing" && choices.libraryLocation === library.parent;
  const location = unchosen
    ? t("libraryChooseFolderLabel")
    : prettyPath(choices.libraryLocation);
  return (
    <Button
      size="md"
      variant="secondary"
      className={styles.location}
      aria-label={
        unchosen
          ? t("libraryChooseFolderName")
          : t("libraryLocationName", { location })
      }
      onClick={async () => {
        const result = await window.pond.query("library.pickFolder", {});
        if (result.ok) update({ libraryLocation: result.path });
      }}
    >
      <IconFolder size={16} aria-hidden />
      <span className={styles.path}>{location}</span>
    </Button>
  );
}

function savesLabel(count: number): string {
  return t("saveCount", { count, number: formatNumber(count) });
}

export function Library(props: StepProps) {
  const { profile, library, choices, update } = props;

  if (profile === "existing") {
    return (
      <div className={styles.form}>
        <div className={styles.card}>
          <span className={styles.name}>{library.name}</span>
          <span className={styles.stats}>{savesLabel(library.saves)}</span>
          <span className={styles.path}>{prettyPath(library.path)}</span>
        </div>
        <ToggleGroup
          aria-label={t("libraryLocationChoiceName")}
          className={styles.choice}
          value={[choices.moveLibrary ? "move" : "keep"]}
          onValueChange={(value) => {
            const next = value[0];
            if (next) {
              update({
                moveLibrary: next === "move",
                libraryLocation: library.parent,
              });
            }
          }}
        >
          <Toggle type="button" size="sm" value="keep">
            {t("libraryKeepHereLabel")}
          </Toggle>
          <Toggle type="button" size="sm" value="move">
            {t("libraryMoveLabel")}
          </Toggle>
        </ToggleGroup>
        {choices.moveLibrary ? <Location {...props} /> : null}
      </div>
    );
  }

  return (
    <div className={styles.row}>
      <Field.Root className={styles.field}>
        <Field.Label className={styles["sr-only"]}>
          {t("libraryNameLabel")}
        </Field.Label>
        <Input.Root size="md" className={styles.input}>
          <Field.Control
            render={<Input.Field />}
            value={choices.libraryName}
            onChange={(event) =>
              update({ libraryName: event.currentTarget.value })
            }
            placeholder={library.name}
            autoComplete="off"
            spellCheck={false}
          />
        </Input.Root>
      </Field.Root>
      <Location {...props} />
    </div>
  );
}

export function Links() {
  return LINKS.map(({ label, url }) => (
    <Button
      key={url}
      size="sm"
      variant="ghost"
      onClick={() => void window.pond.openExternal(url)}
    >
      {label}
    </Button>
  ));
}
