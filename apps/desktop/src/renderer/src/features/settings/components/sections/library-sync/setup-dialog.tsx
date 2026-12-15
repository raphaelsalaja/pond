import { IconEye as Eye, IconEyeSlash as EyeOff } from "@pond/icons";
import { Button, Dialog, Field, Input } from "@pond/ui";
import type {
  LibrarySyncBucket,
  LibrarySyncBucketContents,
  LibrarySyncSecretKind,
  LibrarySyncTarget,
} from "@shared/library-sync-contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { errorCopy } from "@/shared/lib/error-copy";
import { THIS_DEVICE } from "@/shared/lib/platform";
import {
  ChooseStep,
  CodeStep,
  EmailStep,
  POND_ACCOUNT_KEY,
  PondLibraryStep,
  pondFailureCopy,
} from "./pond-steps";
import styles from "./styles.module.css";

const MIN_PASSWORD = 8;

const FAILURES = {
  keys_rejected:
    "The bucket turned down these keys. Check the access key and secret.",
  no_bucket: "There's no bucket with that name. Check the name and endpoint.",
  unreachable:
    "Couldn't reach the bucket. Check the endpoint and your connection.",
  bucket_error:
    "The bucket returned an error. Check its settings and try again.",
  newer_format:
    "A newer version of Pond synced this bucket. Update Pond to use it.",
  not_empty: "This bucket already holds a Library. Go back and check it again.",
  empty: "This bucket holds no Library yet. Go back and check it again.",
  other_library:
    "This bucket holds another Library. Go back and check it again.",
  this_library: "This bucket already syncs the open Library.",
  in_cloud_drive:
    "This Library is in a cloud drive that already syncs it. Move it out first.",
  no_library: "Open a Library first.",
  not_empty_folder:
    "Pick an empty folder, or a new name, for the downloaded Library.",
  signed_out: "Sign in to Pond Sync again.",
  plan_required:
    "Your Pond Sync trial has ended. Subscribe in Settings → Sync to keep syncing.",
  quota_exceeded:
    "Your Pond Sync storage is full. Delete a Library from Pond Sync, or contact Pond.",
} satisfies Record<string, string>;

function failureCopy(reason: keyof typeof FAILURES): string {
  return FAILURES[reason];
}

type Step =
  | { kind: "choose" }
  | { kind: "bucket" }
  | { kind: "email" }
  | { kind: "code"; email: string }
  | { kind: "pondLibrary" }
  | { kind: "password"; bucket: LibrarySyncTarget }
  | {
      kind: "unlock";
      bucket: LibrarySyncTarget;
      contents: Exclude<LibrarySyncBucketContents, "empty">;
    }
  | { kind: "recovery"; code: string };

export function SetupDialog({
  pondSync,
  onClose,
  onChanged,
}: {
  /** Null when there's no Pond Sync server, which leaves a bucket as the only choice. */
  pondSync: "signed_in" | "signed_out" | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const client = useQueryClient();
  const [step, setStep] = useState<Step>({
    kind: pondSync ? "choose" : "bucket",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(errorCopy(cause, "Something went wrong. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const go = (next: Step) => {
    setError(null);
    setStep(next);
  };

  /** Password and unlock go back to where the target was chosen. */
  const back = () =>
    go(
      step.kind === "password" || step.kind === "unlock"
        ? step.bucket.kind === "pond"
          ? { kind: "pondLibrary" }
          : { kind: "bucket" }
        : { kind: "choose" },
    );

  const check = (bucket: LibrarySyncTarget) =>
    run(async () => {
      const result = await window.pond.query("librarySync.checkBucket", bucket);
      if (!result.ok) {
        setError(failureCopy(result.reason));
        return;
      }
      setStep(
        result.contents === "empty"
          ? { kind: "password", bucket }
          : { kind: "unlock", bucket, contents: result.contents },
      );
    });

  const sendCode = (email: string) =>
    run(async () => {
      const result = await window.pond.query("pondSync.requestCode", {
        email,
      });
      if (!result.ok) {
        setError(pondFailureCopy(result.reason));
        return;
      }
      setStep({ kind: "code", email });
    });

  return (
    <Dialog.Root
      open
      onOpenChange={(open, details) => {
        if (busy || step.kind === "recovery") details.cancel();
        else if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup>
          {step.kind === "choose" ? (
            <ChooseStep
              onCancel={onClose}
              onBucket={() => go({ kind: "bucket" })}
              onPond={() =>
                go(
                  pondSync === "signed_in"
                    ? { kind: "pondLibrary" }
                    : { kind: "email" },
                )
              }
            />
          ) : step.kind === "bucket" ? (
            <BucketStep
              busy={busy}
              error={error}
              onBack={pondSync ? back : null}
              onCancel={onClose}
              onSubmit={check}
            />
          ) : step.kind === "email" ? (
            <EmailStep
              busy={busy}
              error={error}
              onBack={back}
              onSubmit={sendCode}
            />
          ) : step.kind === "code" ? (
            <CodeStep
              email={step.email}
              busy={busy}
              error={error}
              onBack={() => go({ kind: "email" })}
              onResend={() => sendCode(step.email)}
              onSubmit={(code) =>
                run(async () => {
                  const result = await window.pond.query("pondSync.signIn", {
                    email: step.email,
                    code,
                  });
                  if (!result.ok) {
                    setError(pondFailureCopy(result.reason));
                    return;
                  }
                  await client.invalidateQueries({
                    queryKey: POND_ACCOUNT_KEY,
                  });
                  setStep({ kind: "pondLibrary" });
                })
              }
            />
          ) : step.kind === "pondLibrary" ? (
            <PondLibraryStep
              busy={busy}
              error={error}
              onBack={back}
              onPick={(library) => check({ kind: "pond", library })}
            />
          ) : step.kind === "password" ? (
            <PasswordStep
              busy={busy}
              error={error}
              onBack={back}
              onSubmit={(password) =>
                run(async () => {
                  const result = await window.pond.query("librarySync.create", {
                    bucket: step.bucket,
                    password,
                  });
                  if (!result.ok) {
                    setError(failureCopy(result.reason));
                    return;
                  }
                  onChanged();
                  setStep({ kind: "recovery", code: result.recoveryCode });
                })
              }
            />
          ) : step.kind === "unlock" ? (
            <UnlockStep
              contents={step.contents}
              where={step.bucket.kind === "pond" ? "pond" : "bucket"}
              busy={busy}
              error={error}
              onBack={back}
              onSubmit={(secret, kind) =>
                run(async () => {
                  const input = { bucket: step.bucket, secret, kind };
                  const result =
                    step.contents === "this_library"
                      ? await window.pond.query("librarySync.connect", input)
                      : await window.pond.query("librarySync.join", input);
                  if (!result.ok) {
                    if (result.reason === "cancelled") return;
                    setError(
                      result.reason === "wrong_secret"
                        ? kind === "password"
                          ? "That sync password doesn't open this Library. Check it, or use the recovery code."
                          : "That recovery code doesn't open this Library. Check it and try again."
                        : failureCopy(result.reason),
                    );
                    return;
                  }
                  onChanged();
                  onClose();
                })
              }
            />
          ) : (
            <RecoveryStep code={step.code} onDone={onClose} />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function FormError({ error }: { error: string | null }) {
  return error ? (
    <Dialog.Description role="alert" data-error>
      {error}
    </Dialog.Description>
  ) : null;
}

function SecretInput({
  label,
  value,
  onValueChange,
  disabled,
  autoComplete,
  inputRef,
  describedBy,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
  autoComplete: string;
  inputRef?: React.Ref<HTMLInputElement>;
  describedBy?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  return (
    <Input.Root size="md">
      <Field.Control
        ref={inputRef}
        render={<Input.Field />}
        type={revealed ? "text" : "password"}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        aria-describedby={describedBy}
      />
      <Input.Action>
        <Button
          type="button"
          icon
          size="xs"
          variant="ghost"
          aria-label={revealed ? `Hide ${label}` : `Show ${label}`}
          aria-pressed={revealed || undefined}
          onClick={() => setRevealed((open) => !open)}
        >
          {revealed ? <EyeOff size={12} /> : <Eye size={12} />}
        </Button>
      </Input.Action>
    </Input.Root>
  );
}

function TextField({
  label,
  hint,
  value,
  onValueChange,
  placeholder,
  disabled,
  missing,
  inputRef,
  autoFocus,
  children,
}: {
  label: string;
  hint?: string;
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled: boolean;
  /** The error shown when the field is empty on submit. */
  missing?: string | null;
  inputRef?: React.Ref<HTMLInputElement>;
  autoFocus?: boolean;
  children?: ReactNode;
}) {
  return (
    <Field.Root invalid={Boolean(missing) || undefined}>
      <Field.Label>{label}</Field.Label>
      {hint ? <Field.Description>{hint}</Field.Description> : null}
      {children ?? (
        <Input.Root size="md">
          <Field.Control
            ref={inputRef}
            render={<Input.Field />}
            value={value}
            onValueChange={onValueChange}
            placeholder={placeholder}
            disabled={disabled}
            autoFocus={autoFocus}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </Input.Root>
      )}
      {missing ? <Field.Error match>{missing}</Field.Error> : null}
    </Field.Root>
  );
}

type BucketDraft = Omit<LibrarySyncBucket, "kind">;

function BucketStep({
  busy,
  error,
  onBack,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  /** Null when the dialog opens here, with no step to go back to. */
  onBack: (() => void) | null;
  onCancel: () => void;
  error: string | null;
  onSubmit: (bucket: LibrarySyncBucket) => void;
}) {
  const [draft, setDraft] = useState<BucketDraft>({
    endpoint: "",
    region: "auto",
    bucket: "",
    accessKeyId: "",
    secretAccessKey: "",
  });
  const [submitted, setSubmitted] = useState(false);
  const regionField = useRef<HTMLInputElement>(null);
  const bucketField = useRef<HTMLInputElement>(null);
  const accessKeyField = useRef<HTMLInputElement>(null);
  const secretField = useRef<HTMLInputElement>(null);
  const set = (key: keyof BucketDraft) => (value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const missing = (key: keyof BucketDraft, message: string) =>
    submitted && !draft[key].trim() ? message : null;

  return (
    <form
      noValidate
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        const required = [
          { value: draft.region, field: regionField },
          { value: draft.bucket, field: bucketField },
          { value: draft.accessKeyId, field: accessKeyField },
          { value: draft.secretAccessKey, field: secretField },
        ];
        const empty = required.find((entry) => !entry.value.trim());
        if (empty) {
          empty.field.current?.focus();
          return;
        }
        onSubmit({
          endpoint: draft.endpoint.trim(),
          region: draft.region.trim(),
          bucket: draft.bucket.trim(),
          accessKeyId: draft.accessKeyId.trim(),
          secretAccessKey: draft.secretAccessKey.trim(),
        });
      }}
    >
      <Dialog.Header>
        <Dialog.Title>Connect a Bucket</Dialog.Title>
      </Dialog.Header>
      <Dialog.Content className={styles.content}>
        <Dialog.Description>
          Pond encrypts every file before it leaves {THIS_DEVICE}. Use an empty
          bucket, or the one another computer already syncs.
        </Dialog.Description>
        <TextField
          label="Endpoint"
          hint="Leave empty for Amazon S3."
          placeholder="https://abc123.r2.cloudflarestorage.com"
          value={draft.endpoint}
          onValueChange={set("endpoint")}
          disabled={busy}
          autoFocus
        />
        <TextField
          label="Region"
          hint="Use auto for Cloudflare R2."
          value={draft.region}
          onValueChange={set("region")}
          disabled={busy}
          inputRef={regionField}
          missing={missing("region", "Enter the bucket's region.")}
        />
        <TextField
          label="Bucket"
          placeholder="pond-library"
          value={draft.bucket}
          onValueChange={set("bucket")}
          disabled={busy}
          inputRef={bucketField}
          missing={missing("bucket", "Enter the bucket's name.")}
        />
        <TextField
          label="Access Key ID"
          value={draft.accessKeyId}
          onValueChange={set("accessKeyId")}
          disabled={busy}
          inputRef={accessKeyField}
          missing={missing("accessKeyId", "Enter the access key ID.")}
        />
        <TextField
          label="Secret Access Key"
          value={draft.secretAccessKey}
          onValueChange={set("secretAccessKey")}
          disabled={busy}
          missing={missing("secretAccessKey", "Enter the secret access key.")}
        >
          <SecretInput
            label="Secret Access Key"
            value={draft.secretAccessKey}
            onValueChange={set("secretAccessKey")}
            disabled={busy}
            autoComplete="off"
            inputRef={secretField}
          />
        </TextField>
        <FormError error={error} />
      </Dialog.Content>
      <Dialog.Footer>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={onBack ?? onCancel}
        >
          {onBack ? "Back" : "Cancel"}
        </Button>
        <Button type="submit" loading={busy}>
          Connect
        </Button>
      </Dialog.Footer>
    </form>
  );
}

function PasswordStep({
  busy,
  error,
  onBack,
  onSubmit,
}: {
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onSubmit: (password: string) => void;
}) {
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const short = password.length < MIN_PASSWORD;
  const missing = submitted && short;

  return (
    <form
      noValidate
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (short) {
          field.current?.focus();
          return;
        }
        onSubmit(password);
      }}
    >
      <Dialog.Header>
        <Dialog.Title>Choose a Sync Password</Dialog.Title>
      </Dialog.Header>
      <Dialog.Content className={styles.content}>
        <Dialog.Description>
          Every computer that syncs this Library needs it. Pond can&apos;t reset
          it, so you&apos;ll get a recovery code next.
        </Dialog.Description>
        <Field.Root invalid={missing || undefined}>
          <Field.Label>Sync Password</Field.Label>
          <Field.Description>
            At least {MIN_PASSWORD} characters.
          </Field.Description>
          <SecretInput
            label="Sync Password"
            value={password}
            onValueChange={setPassword}
            disabled={busy}
            autoComplete="new-password"
            inputRef={field}
          />
          {missing ? (
            <Field.Error match>
              Sync password must be at least {MIN_PASSWORD} characters.
            </Field.Error>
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
          Turn On Sync
        </Button>
      </Dialog.Footer>
    </form>
  );
}

function UnlockStep({
  contents,
  where,
  busy,
  error,
  onBack,
  onSubmit,
}: {
  contents: Exclude<LibrarySyncBucketContents, "empty">;
  where: "bucket" | "pond";
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onSubmit: (secret: string, kind: LibrarySyncSecretKind) => void;
}) {
  const [kind, setKind] = useState<LibrarySyncSecretKind>("password");
  const [secret, setSecret] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const label = kind === "password" ? "Sync Password" : "Recovery Code";
  const missing = submitted && !secret.trim();
  const joining = contents === "other_library";

  return (
    <form
      noValidate
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (!secret.trim()) {
          field.current?.focus();
          return;
        }
        onSubmit(kind === "password" ? secret : secret.trim(), kind);
      }}
    >
      <Dialog.Header>
        <Dialog.Title>
          {joining ? "Download a Synced Library" : "Reconnect This Library"}
        </Dialog.Title>
      </Dialog.Header>
      <Dialog.Content className={styles.content}>
        <Dialog.Description>
          {joining
            ? `Enter this Library's sync password to download it as a new Library on ${THIS_DEVICE}.`
            : `${where === "pond" ? "Pond Sync" : "This bucket"} already syncs this Library. Enter its sync password to pick up where it left off.`}
        </Dialog.Description>
        <Field.Root invalid={missing || undefined}>
          <Field.Label>{label}</Field.Label>
          <SecretInput
            label={label}
            value={secret}
            onValueChange={setSecret}
            disabled={busy}
            autoComplete={kind === "password" ? "current-password" : "off"}
            inputRef={field}
          />
          {missing ? (
            <Field.Error match>
              {kind === "password"
                ? "Enter the sync password."
                : "Enter the recovery code."}
            </Field.Error>
          ) : null}
        </Field.Root>
        <Button
          type="button"
          variant="link"
          className={styles.switch}
          disabled={busy}
          onClick={() => {
            setKind(kind === "password" ? "recovery" : "password");
            setSecret("");
            setSubmitted(false);
          }}
        >
          {kind === "password"
            ? "Use Recovery Code Instead"
            : "Use Sync Password Instead"}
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
          {joining ? "Download Library" : "Reconnect"}
        </Button>
      </Dialog.Footer>
    </form>
  );
}

function RecoveryStep({ code, onDone }: { code: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function copy() {
    setError(null);
    try {
      const result = await window.pond.query("clipboard.writeText", {
        text: code,
      });
      if (result.ok) {
        setCopied(true);
        return;
      }
    } catch {
      /** A failed call reads the same as a refused clipboard. */
    }
    setError("Couldn't copy the code. Select it and copy it instead.");
  }

  return (
    <>
      <Dialog.Header>
        <Dialog.Title>Save Your Recovery Code</Dialog.Title>
      </Dialog.Header>
      <Dialog.Content className={styles.content}>
        <Dialog.Description>
          It opens this Library if you forget the sync password. Pond won&apos;t
          show it again, and nobody can reset it for you.
        </Dialog.Description>
        <Input.Root size="md">
          <Input.Field
            aria-label="Recovery Code"
            className={styles.code}
            value={code}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
        </Input.Root>
        <FormError error={error} />
      </Dialog.Content>
      <Dialog.Footer>
        <Button variant="secondary" onClick={() => void copy()}>
          {copied ? "Copied" : "Copy Code"}
        </Button>
        <Button onClick={onDone}>Done</Button>
      </Dialog.Footer>
    </>
  );
}
