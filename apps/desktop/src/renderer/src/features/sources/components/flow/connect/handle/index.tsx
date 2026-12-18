import { Button, Field, Input } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useRef, useState } from "react";
import { connectFlow } from "@/features/sources/state/connect-flow";
import styles from "./styles.module.css";

const t = messages("sources");

interface HandleFormProps {
  label: string;
  notFound: boolean;
}

export function HandleForm({ label, notFound }: HandleFormProps) {
  const [handle, setHandle] = useState("");
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const submit = async () => {
    if (!handle.trim()) {
      setMissing(true);
      field.current?.focus();
      return;
    }
    setBusy(true);
    await connectFlow.submitHandle(handle);
    setBusy(false);
  };
  return (
    <form
      className={styles.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field.Root invalid={missing || notFound || undefined}>
        <Field.Label>{t("handleFieldLabel", { source: label })}</Field.Label>
        <Input.Root>
          <Input.Prefix>@</Input.Prefix>
          <Input.Field
            ref={field}
            autoFocus
            value={handle}
            placeholder="you.bsky.social"
            spellCheck={false}
            autoCapitalize="none"
            onChange={(event) => {
              setHandle(event.target.value);
              if (event.target.value.trim()) setMissing(false);
            }}
          />
        </Input.Root>
        {missing ? (
          <Field.Error match>
            {t("handleMissingMessage", { source: label })}
          </Field.Error>
        ) : notFound ? (
          <Field.Error match>{t("handleNotFoundMessage")}</Field.Error>
        ) : (
          <Field.Description>{t("handleDescription")}</Field.Description>
        )}
      </Field.Root>
      <Button type="submit" loading={busy}>
        {t("connectLabel")}
      </Button>
    </form>
  );
}
