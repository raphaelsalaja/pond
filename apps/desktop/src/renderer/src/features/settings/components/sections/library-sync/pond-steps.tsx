import { Button, ContentRow, Dialog, Field, Input } from "@pond/ui";
import type { PondSyncFailure } from "@shared/pond-sync-contracts";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { formatBytes, formatDate } from "@/shared/lib/format";
import { THIS_DEVICE } from "@/shared/lib/platform";
import styles from "./styles.module.css";

export const POND_ACCOUNT_KEY = ["pond-sync-account"];
const LIBRARIES_KEY = ["pond-sync-libraries"];

const POND_FAILURES = {
  bad_email: "Enter an email address like name@example.com.",
  too_soon: "Wait a few seconds, then send a new code.",
  code_wrong: "That code doesn't match. Check the email and try again.",
  code_expired: "That code has expired. Send a new one.",
  too_many_attempts: "That code was tried too many times. Send a new one.",
  signed_out: "Sign in to Pond Sync again.",
  already_subscribed: "This account already has a plan.",
  no_subscription: "This account has no plan to manage yet.",
  billing_unavailable: "Plans aren't available on this Pond Sync server.",
  unreachable: "Couldn't reach Pond Sync. Check your connection.",
  server_error: "Pond Sync didn't answer. Try again in a moment.",
} satisfies Record<PondSyncFailure, string>;

export function pondFailureCopy(reason: PondSyncFailure): string {
  return POND_FAILURES[reason];
}

function FormError({ error }: { error: string | null }) {
  return error ? (
    <Dialog.Description role="alert" data-error>
      {error}
    </Dialog.Description>
  ) : null;
}

export function ChooseStep({
  onPond,
  onBucket,
  onCancel,
}: {
  onPond: () => void;
  onBucket: () => void;
  onCancel: () => void;
}) {
  return (
    <>
      <Dialog.Header>
        <Dialog.Title>Set Up Sync</Dialog.Title>
      </Dialog.Header>
      <Dialog.Content className={styles.content}>
        <Dialog.Description>
          Pond encrypts every file before it leaves {THIS_DEVICE}, wherever it
          syncs.
        </Dialog.Description>
        <div className={styles.choices}>
          <Button
            variant="bare"
            width="full"
            className={styles.choice}
            onClick={onPond}
          >
            <ContentRow.Content>
              <ContentRow.Title>Pond Sync</ContentRow.Title>
              <ContentRow.Description>
                Sign in with your email. Free for 14 days.
              </ContentRow.Description>
            </ContentRow.Content>
          </Button>
          <Button
            variant="bare"
            width="full"
            className={styles.choice}
            onClick={onBucket}
          >
            <ContentRow.Content>
              <ContentRow.Title>Your Own Bucket</ContentRow.Title>
              <ContentRow.Description>
                Amazon S3, Cloudflare R2, Backblaze B2 or MinIO.
              </ContentRow.Description>
            </ContentRow.Content>
          </Button>
        </div>
      </Dialog.Content>
      <Dialog.Footer>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </Dialog.Footer>
    </>
  );
}

export function EmailStep({
  busy,
  error,
  onBack,
  onSubmit,
}: {
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onSubmit: (email: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const missing = submitted && !email.trim();

  return (
    <form
      noValidate
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (!email.trim()) {
          field.current?.focus();
          return;
        }
        onSubmit(email.trim());
      }}
    >
      <Dialog.Header>
        <Dialog.Title>Sign In to Pond Sync</Dialog.Title>
      </Dialog.Header>
      <Dialog.Content className={styles.content}>
        <Dialog.Description>
          Pond emails you a code. A new email makes a new account.
        </Dialog.Description>
        <Field.Root invalid={missing || undefined}>
          <Field.Label>Email</Field.Label>
          <Input.Root size="md">
            <Field.Control
              ref={field}
              render={<Input.Field />}
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="send"
              placeholder="name@example.com"
              value={email}
              onValueChange={setEmail}
              disabled={busy}
              required
              autoFocus
            />
          </Input.Root>
          {missing ? (
            <Field.Error match>Enter your email address.</Field.Error>
          ) : null}
        </Field.Root>
        <FormError error={error} />
      </Dialog.Content>
      <Dialog.Footer>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={onBack}
        >
          Back
        </Button>
        <Button type="submit" loading={busy}>
          Send Code
        </Button>
      </Dialog.Footer>
    </form>
  );
}

export function CodeStep({
  email,
  busy,
  error,
  onBack,
  onResend,
  onSubmit,
}: {
  email: string;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onResend: () => void;
  onSubmit: (code: string) => void;
}) {
  const [code, setCode] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const digits = code.replaceAll(/\D/g, "");
  const missing = submitted && digits.length !== 6;

  return (
    <form
      noValidate
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (digits.length !== 6) {
          field.current?.focus();
          return;
        }
        onSubmit(digits);
      }}
    >
      <Dialog.Header>
        <Dialog.Title>Enter the Code</Dialog.Title>
      </Dialog.Header>
      <Dialog.Content className={styles.content}>
        <Dialog.Description>
          Pond sent a 6-digit code to {email}. It works for 10 minutes.
        </Dialog.Description>
        <Field.Root invalid={missing || undefined}>
          <Field.Label>Code</Field.Label>
          <Input.Root size="md">
            <Field.Control
              ref={field}
              render={<Input.Field />}
              className={styles.code}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              placeholder="123456"
              value={code}
              onValueChange={setCode}
              disabled={busy}
              required
              autoFocus
            />
          </Input.Root>
          {missing ? (
            <Field.Error match>Enter the 6-digit code.</Field.Error>
          ) : null}
        </Field.Root>
        <Button
          type="button"
          variant="link"
          className={styles.switch}
          disabled={busy}
          onClick={onResend}
        >
          Send a New Code
        </Button>
        <FormError error={error} />
      </Dialog.Content>
      <Dialog.Footer>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={onBack}
        >
          Back
        </Button>
        <Button type="submit" loading={busy}>
          Sign In
        </Button>
      </Dialog.Footer>
    </form>
  );
}

/** Which Library to sync: the open one, or one already in Pond Sync to download. */
export function PondLibraryStep({
  busy,
  error,
  onBack,
  onPick,
}: {
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onPick: (library: string) => void;
}) {
  const libraries = useQuery({
    queryKey: LIBRARIES_KEY,
    queryFn: () => window.pond.query("pondSync.libraries", {}),
  });
  const data = libraries.data;
  const openLibrary = data?.ok ? data.openLibrary : null;
  const others = data?.ok
    ? data.libraries.filter((library) => library.id !== openLibrary)
    : [];
  const alreadyThere = Boolean(
    data?.ok && data.libraries.some((library) => library.id === openLibrary),
  );
  const loadError =
    data && !data.ok
      ? pondFailureCopy(data.reason)
      : libraries.isError
        ? pondFailureCopy("server_error")
        : null;

  return (
    <>
      <Dialog.Header>
        <Dialog.Title>Choose a Library</Dialog.Title>
      </Dialog.Header>
      <Dialog.Content className={styles.content} aria-busy={busy}>
        <Dialog.Description>
          Pond Sync can&apos;t read Library names, so other Libraries show by
          size and when they last synced.
        </Dialog.Description>
        {data?.ok ? (
          <div className={styles.choices}>
            <Button
              variant="bare"
              width="full"
              className={styles.choice}
              disabled={busy || !openLibrary}
              onClick={() => openLibrary && onPick(openLibrary)}
            >
              <ContentRow.Content>
                <ContentRow.Title>This Library</ContentRow.Title>
                <ContentRow.Description>
                  {!openLibrary
                    ? "Open a Library first."
                    : alreadyThere
                      ? "Pond Sync already has it. Reconnect to keep syncing."
                      : "Keep the open Library in Pond Sync."}
                </ContentRow.Description>
              </ContentRow.Content>
            </Button>
            {others.map((library) => (
              <Button
                key={library.id}
                variant="bare"
                width="full"
                className={styles.choice}
                disabled={busy}
                onClick={() => onPick(library.id)}
              >
                <ContentRow.Content>
                  <ContentRow.Title>
                    Library From {formatDate(library.createdAt)}
                  </ContentRow.Title>
                  <ContentRow.Description>
                    {formatBytes(library.usedBytes)}, last synced{" "}
                    {formatDate(library.updatedAt)}. Download it as a new
                    Library.
                  </ContentRow.Description>
                </ContentRow.Content>
              </Button>
            ))}
          </div>
        ) : loadError ? null : (
          <Dialog.Description>Checking Pond Sync</Dialog.Description>
        )}
        <FormError error={error ?? loadError} />
      </Dialog.Content>
      <Dialog.Footer>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={onBack}
        >
          Back
        </Button>
        {loadError ? (
          <Button
            type="button"
            loading={libraries.isFetching}
            onClick={() => void libraries.refetch()}
          >
            Try Again
          </Button>
        ) : null}
      </Dialog.Footer>
    </>
  );
}
