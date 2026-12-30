import { Button, Dialog, Empty, Field, Input } from "@pond/ui";
import type {
  RemoteLibraryApi,
  RemoteLibraryState,
  RemoteServer,
} from "@shared/remote-library-contracts";
import { MotionConfig } from "motion/react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { RemoteLibrary } from "./library";
import styles from "./styles.module.css";

declare global {
  interface Window {
    pondRemoteLibrary?: RemoteLibraryApi;
  }
}

interface ConnectFormProps {
  api: RemoteLibraryApi;
  onConnected: (server: RemoteServer) => void;
}

function ConnectForm({ api, onConnected }: ConnectFormProps) {
  const [address, setAddress] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!address.trim() || !token.trim()) {
      setError("Enter the server's address and token.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await api.connect({ address, token });
    setBusy(false);
    if (result.ok) onConnected(result.server);
    else setError(result.error);
  };

  return (
    <Empty.Root className={styles.empty}>
      <Empty.Title>Connect to Server</Empty.Title>
      <Empty.Description>
        Browse and save to a Library that Pond serves from another computer.
        Your own Library stays as it is.
      </Empty.Description>
      <form className={styles.form} onSubmit={submit} noValidate>
        <Field.Root>
          <Field.Label>Address</Field.Label>
          <Input.Root>
            <Field.Control
              render={<Input.Field />}
              value={address}
              onChange={(event) => setAddress(event.currentTarget.value)}
              placeholder="100.64.0.2 or https://pond.example.com"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              disabled={busy}
              autoFocus
            />
          </Input.Root>
        </Field.Root>
        <Field.Root>
          <Field.Label>Token</Field.Label>
          <Input.Root>
            <Field.Control
              render={<Input.Field />}
              type="password"
              value={token}
              onChange={(event) => setToken(event.currentTarget.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              disabled={busy}
            />
          </Input.Root>
          <Field.Description>
            The server prints where its token is when it starts. It&apos;s in
            the server-token file, or POND_SERVER_TOKEN if you set one.
          </Field.Description>
        </Field.Root>
        <p className={styles.error} role="alert">
          {error}
        </p>
        <Empty.Action>
          <Button type="submit" loading={busy} disabled={busy}>
            Connect
          </Button>
        </Empty.Action>
      </form>
    </Empty.Root>
  );
}

interface UnreachableProps {
  address: string;
  message: string;
  onRetry: () => Promise<void>;
  onForget: () => Promise<void>;
}

function Unreachable({
  address,
  message,
  onRetry,
  onForget,
}: UnreachableProps) {
  const [busy, setBusy] = useState(false);
  const act = async (run: () => Promise<void>) => {
    setBusy(true);
    await run();
    setBusy(false);
  };
  return (
    <Empty.Root className={styles.empty}>
      <Empty.Title>Server Not Reachable</Empty.Title>
      <Empty.Description aria-live="polite">
        <span className={styles.address}>{address}</span> {message}
      </Empty.Description>
      <Empty.Action>
        <Button loading={busy} disabled={busy} onClick={() => act(onRetry)}>
          Try Again
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => act(onForget)}
        >
          Forget Server
        </Button>
      </Empty.Action>
    </Empty.Root>
  );
}

export function RemoteLibraryWindow() {
  const api = window.pondRemoteLibrary;
  const [state, setState] = useState<RemoteLibraryState | null>(null);

  useEffect(() => {
    if (!api) return;
    let active = true;
    void api.state().then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, [api]);

  if (!api) return null;

  const retry = async () => setState(await api.state());
  const disconnect = async () => {
    await api.disconnect();
    setState({ status: "disconnected" });
  };

  return (
    <MotionConfig reducedMotion="user">
      <main className={styles.root}>
        <div className={styles.drag} />
        {state?.status === "connected" ? (
          <RemoteLibrary
            api={api}
            server={state.server}
            onDisconnect={disconnect}
          />
        ) : null}
        {state?.status === "unreachable" ? (
          <Unreachable
            address={state.address}
            message={state.message}
            onRetry={retry}
            onForget={disconnect}
          />
        ) : null}
        {state?.status === "disconnected" ? (
          <ConnectForm
            api={api}
            onConnected={(server) => setState({ status: "connected", server })}
          />
        ) : null}
      </main>
      <Dialog.Host />
    </MotionConfig>
  );
}
