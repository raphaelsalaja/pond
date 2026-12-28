import { Button, Dialog, Field, Input } from "@pond/ui";
import { messages } from "@shared/i18n";
import type { QueryResult } from "@shared/query-contracts";
import { parseRemoteFolderLink } from "@shared/remote-folder-link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  remoteFolderProblemMessage,
  remoteFolderService,
} from "@/features/sources/hooks/use-watched-folder";
import {
  linkFolderFlow,
  useLinkFolderOpen,
} from "@/features/sources/state/link-folder-flow";
import { watchedFolderFlow } from "@/features/sources/state/watched-folder-flow";
import styles from "./styles.module.css";

const t = messages("sources");

type AddLinkResult = QueryResult<"autoImport.addLink">;
type AddLink = (link: string) => Promise<AddLinkResult>;
type Refusal = Extract<AddLinkResult, { ok: false }>["reason"];

function refusalMessage(
  reason: Refusal,
  kind: "icloud-album" | "google-drive",
): string {
  switch (reason) {
    case "invalid":
      return t("folderLinkInvalidMessage");
    case "watched":
      return t("folderLinkWatchedMessage");
    case "unavailable":
      return t("folderLinkUnavailableMessage");
    case "sign-in":
    case "signed-out":
    case "cancelled":
      return t("folderLinkSignInMessage");
    default:
      return remoteFolderProblemMessage(kind, reason);
  }
}

function addLink(link: string): Promise<AddLinkResult> {
  return window.pond.query("autoImport.addLink", { link });
}

function cancelLink(): void {
  void window.pond.query("autoImport.cancelLink", {});
}

/** Whether this build of Pond can sign in to Google, which a Drive folder needs. */
function useGoogleDrive(enabled: boolean): boolean {
  const status = useQuery({
    queryKey: ["watched-folder", "google-drive"],
    queryFn: async () =>
      (await window.pond.query("autoImport.status", {})).googleDrive,
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return status.data ?? false;
}

export function LinkFolderForm({
  googleDrive,
  add,
  cancel,
  onAdded,
}: {
  googleDrive: boolean;
  add: AddLink;
  /** Stops an add still running, so closing the dialog adds nothing later. */
  cancel: () => void;
  onAdded: () => void;
}) {
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const kind = parseRemoteFolderLink(link)?.target.kind;

  /** Closing the dialog mid-add, most often to leave Google's sign-in, ends that add. */
  useEffect(
    () => () => {
      if (submitting.current) cancel();
    },
    [cancel],
  );

  async function submit() {
    if (submitting.current) return;
    const problem = !link.trim()
      ? t("folderLinkEmptyMessage")
      : !kind
        ? t("folderLinkInvalidMessage")
        : kind === "google-drive" && !googleDrive
          ? t("folderLinkUnavailableMessage")
          : null;
    if (problem || !kind) {
      setError(problem);
      field.current?.focus();
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await add(link);
      if (result.ok) {
        onAdded();
        return;
      }
      setError(refusalMessage(result.reason, kind));
    } catch {
      setError(
        t("folderLinkUnreachableMessage", {
          service: remoteFolderService(kind),
        }),
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Dialog.Header>
        <Dialog.Title>{t("newFolderFromLinkLabel")}</Dialog.Title>
      </Dialog.Header>
      <Dialog.Content className={styles.content}>
        <Dialog.Description>
          {googleDrive
            ? t("folderLinkDescription")
            : t("folderLinkAlbumDescription")}
        </Dialog.Description>
        <Field.Root>
          <Field.Label>{t("folderLinkFieldLabel")}</Field.Label>
          <Input.Root size="md" className={styles.control}>
            <Field.Control
              render={<Input.Field ref={field} />}
              value={link}
              onValueChange={(value) => {
                setLink(value);
                setError(null);
              }}
              disabled={busy}
              autoFocus
              inputMode="url"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              aria-invalid={!!error}
            />
          </Input.Root>
        </Field.Root>
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : busy && kind === "google-drive" ? (
          <p className={styles.hint} role="status">
            {t("folderLinkSignInHint")}
          </p>
        ) : null}
      </Dialog.Content>
      <Dialog.Footer>
        <Dialog.Cancel />
        <Button type="submit" loading={busy}>
          {t("folderLinkAddLabel")}
        </Button>
      </Dialog.Footer>
    </form>
  );
}

/** Adds an iCloud Shared Album or a Google Drive folder as a watched folder from its link. */
export function LinkFolderDialog() {
  const open = useLinkFolderOpen();
  const client = useQueryClient();
  const googleDrive = useGoogleDrive(open);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) linkFolderFlow.close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup>
          {open ? (
            <LinkFolderForm
              googleDrive={googleDrive}
              add={addLink}
              cancel={cancelLink}
              onAdded={() => {
                linkFolderFlow.close();
                watchedFolderFlow.added();
                void client.invalidateQueries({ queryKey: ["watched-folder"] });
              }}
            />
          ) : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
