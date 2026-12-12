import { Button } from "@pond/ui";
import { useState } from "react";
import { copySetupText } from "../copy-text";
import styles from "./styles.module.css";

export function JsonBlock({ json }: { json: string }) {
  const [copied, setCopied] = useState(false);
  const [copying, setCopying] = useState(false);
  return (
    <>
      <pre className={styles.code}>
        <code>{json}</code>
      </pre>
      <Button
        size="sm"
        variant="secondary"
        disabled={!json}
        loading={copying}
        onClick={() => {
          void (async () => {
            setCopying(true);
            setCopied(false);
            const done = await copySetupText(json, "Couldn't Copy the Config");
            setCopied(done);
            setCopying(false);
          })();
        }}
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </>
  );
}
