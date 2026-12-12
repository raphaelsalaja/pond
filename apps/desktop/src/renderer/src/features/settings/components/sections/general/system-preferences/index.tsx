import { Input } from "@pond/ui";
import { useId, useState } from "react";
import {
  notifyPrefsSaveFailed,
  savePrefsSection,
  usePrefs,
} from "@/shared/state/prefs";
import styles from "./styles.module.css";

/** Chromium's proxy rules take a scheme, a host and a port, without a path or sign-in. */
const PROXY_URL =
  /^(?:https?|socks[45]?):\/\/(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\]):(\d{1,5})$/i;

function isProxyUrl(value: string): boolean {
  const port = Number(PROXY_URL.exec(value)?.[1]);
  return port >= 1 && port <= 65_535;
}

export function SystemPreferences() {
  const id = useId();
  const [prefs] = usePrefs("system");
  const [proxyUrl, setProxyUrl] = useState(prefs.proxyUrl);
  const [synced, setSynced] = useState(prefs.proxyUrl);
  const [invalid, setInvalid] = useState(false);
  /** A change saved elsewhere replaces the field, unless you're editing it. */
  if (prefs.proxyUrl !== synced) {
    setSynced(prefs.proxyUrl);
    if (proxyUrl === synced) setProxyUrl(prefs.proxyUrl);
  }
  const commit = () => {
    const next = proxyUrl.trim();
    if (next && !isProxyUrl(next)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setProxyUrl(next);
    if (next === prefs.proxyUrl) return;
    void savePrefsSection("system", { proxyUrl: next }).then(
      () => window.pond.query("system.applyPrefs", {}),
      notifyPrefsSaveFailed,
    );
  };
  return (
    <label className={styles.field} htmlFor={id}>
      Proxy URL
      <Input.Root>
        <Input.Field
          id={id}
          value={proxyUrl}
          placeholder="http://127.0.0.1:8080"
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-description`}
          onValueChange={(value) => {
            setProxyUrl(value);
            if (invalid) setInvalid(false);
          }}
          onBlur={commit}
        />
      </Input.Root>
      {invalid ? (
        <span id={`${id}-description`} role="alert" data-error>
          Enter an address like http://127.0.0.1:8080.
        </span>
      ) : (
        <span id={`${id}-description`}>
          An HTTP or SOCKS address for Pond&apos;s requests.
        </span>
      )}
    </label>
  );
}
